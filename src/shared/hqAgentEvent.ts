/**
 * HQ agent event format, version 1.
 * Pure TypeScript: no React, no DOM, no network.
 */

export type HqAgentSourceKind = 'measured' | 'self_reported' | 'staged' | 'not_connected' | 'unknown';
export type HqAgentState = 'started' | 'working' | 'failed' | 'stopped' | 'needs_approval' | 'done' | 'unknown';
export type HqAgentNext = 'wait' | 'approve' | 'retry' | 'none';
export type HqAgentLang = 'ko' | 'en';

export type HqAgentStateShape =
  | 'hollow-circle'
  | 'half-circle'
  | 'cross-in-square'
  | 'hollow-square'
  | 'two-bars'
  | 'filled-circle-check'
  | 'dashed-circle-question';

export type HqAgentSourceShape =
  | 'filled-diamond'
  | 'speech-bubble'
  | 'dashed-triangle'
  | 'broken-ring'
  | 'dashed-diamond-question';

export interface HqAgentSource {
  kind: HqAgentSourceKind;
  name: string;
}

export interface HqAgentEvidence {
  label: string;
  ref?: string;
}

export interface HqAgentEvent {
  v: 1;
  id: string;
  at: string;
  source: HqAgentSource;
  task: string;
  state: HqAgentState;
  evidence: HqAgentEvidence[];
  unknown: string[];
  next?: HqAgentNext;
}

export type ReadHqAgentEventResult =
  | { ok: true; event: HqAgentEvent }
  | { ok: false; reason: string };

export interface HqAgentSymbolEntry<TShape extends string = string> {
  readonly shape: TShape;
  readonly glyph: string;
  readonly label: Readonly<Record<HqAgentLang, string>>;
}

export const HQ_AGENT_STATES: readonly HqAgentState[] = Object.freeze([
  'started',
  'working',
  'failed',
  'stopped',
  'needs_approval',
  'done',
  'unknown',
]);

export const HQ_AGENT_SOURCE_KINDS: readonly HqAgentSourceKind[] = Object.freeze([
  'measured',
  'self_reported',
  'staged',
  'not_connected',
  'unknown',
]);

export const HQ_AGENT_KNOWN_SOURCE_KINDS: readonly Exclude<HqAgentSourceKind, 'unknown'>[] = Object.freeze([
  'measured',
  'self_reported',
  'staged',
  'not_connected',
]);

export const HQ_AGENT_NEXT_OPTIONS: readonly HqAgentNext[] = Object.freeze([
  'wait',
  'approve',
  'retry',
  'none',
]);

const STATE_SET: ReadonlySet<string> = new Set(HQ_AGENT_STATES);
const KNOWN_SOURCE_KIND_SET: ReadonlySet<string> = new Set(HQ_AGENT_KNOWN_SOURCE_KINDS);
const NEXT_SET: ReadonlySet<string> = new Set(HQ_AGENT_NEXT_OPTIONS);

const ISO_TIME_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(Z|([+-])(\d{2}):(\d{2}))$/;

/**
 * Single table of distinct geometric shapes, non-emoji text glyphs, and
 * short ko/en labels for every state and source kind.
 */
export const HQ_AGENT_SYMBOLS: {
  readonly state: Readonly<Record<HqAgentState, HqAgentSymbolEntry<HqAgentStateShape>>>;
  readonly source: Readonly<Record<HqAgentSourceKind, HqAgentSymbolEntry<HqAgentSourceShape>>>;
} = Object.freeze({
  state: Object.freeze({
    started: Object.freeze({
      shape: 'hollow-circle',
      glyph: '○',
      label: Object.freeze({ ko: '시작함', en: 'Started' }),
    }),
    working: Object.freeze({
      shape: 'half-circle',
      glyph: '◐',
      label: Object.freeze({ ko: '작업 중', en: 'Working' }),
    }),
    failed: Object.freeze({
      shape: 'cross-in-square',
      glyph: '⊠',
      label: Object.freeze({ ko: '실패함', en: 'Failed' }),
    }),
    stopped: Object.freeze({
      shape: 'hollow-square',
      glyph: '□',
      label: Object.freeze({ ko: '멈춤', en: 'Stopped' }),
    }),
    needs_approval: Object.freeze({
      shape: 'two-bars',
      glyph: '‖',
      label: Object.freeze({ ko: '승인 대기', en: 'Needs approval' }),
    }),
    done: Object.freeze({
      shape: 'filled-circle-check',
      glyph: '✓',
      label: Object.freeze({ ko: '끝남', en: 'Done' }),
    }),
    unknown: Object.freeze({
      shape: 'dashed-circle-question',
      glyph: '?',
      label: Object.freeze({ ko: '알 수 없음', en: 'Unknown' }),
    }),
  }),
  source: Object.freeze({
    measured: Object.freeze({
      shape: 'filled-diamond',
      glyph: '◆',
      label: Object.freeze({ ko: '측정됨', en: 'Measured' }),
    }),
    self_reported: Object.freeze({
      shape: 'speech-bubble',
      glyph: '◫',
      label: Object.freeze({ ko: 'AI 자체 보고', en: 'Self-reported' }),
    }),
    staged: Object.freeze({
      shape: 'dashed-triangle',
      glyph: '△',
      label: Object.freeze({ ko: '시연 자료', en: 'Staged' }),
    }),
    not_connected: Object.freeze({
      shape: 'broken-ring',
      glyph: '⊘',
      label: Object.freeze({ ko: '연결 안 됨', en: 'Not connected' }),
    }),
    unknown: Object.freeze({
      shape: 'dashed-diamond-question',
      glyph: '◇',
      label: Object.freeze({ ko: '출처 불명', en: 'Unknown source' }),
    }),
  }),
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readTrimmedString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Validates an ISO 8601 date-time string without accepting rolled-over calendar dates. */
export function parseHqAgentEventTime(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const match = ISO_TIME_PATTERN.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] === undefined ? 0 : Number(match[6]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  if (hour > 23 || minute > 59 || second > 59) return null;
  if (match[7] !== 'Z') {
    const offHour = Number(match[9]);
    const offMinute = Number(match[10]);
    if (offHour > 23 || offMinute > 59) return null;
  }
  const calendar = new Date(Date.UTC(year, month - 1, day));
  if (
    calendar.getUTCFullYear() !== year ||
    calendar.getUTCMonth() !== month - 1 ||
    calendar.getUTCDate() !== day
  ) {
    return null;
  }
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function addUnique(target: string[], item: string): void {
  if (!target.includes(item)) target.push(item);
}

function readSource(raw: unknown, unknown: string[]): HqAgentSource {
  if (!isRecord(raw)) {
    addUnique(unknown, 'source');
    return { kind: 'unknown', name: 'unknown' };
  }
  const rawKind = raw.kind;
  let kind: HqAgentSourceKind = 'unknown';
  if (typeof rawKind === 'string' && KNOWN_SOURCE_KIND_SET.has(rawKind)) {
    kind = rawKind as Exclude<HqAgentSourceKind, 'unknown'>;
  } else {
    addUnique(unknown, 'source');
  }
  const parsedName = readTrimmedString(raw.name);
  if (!parsedName) {
    addUnique(unknown, 'source');
    return { kind, name: 'unknown' };
  }
  return { kind, name: parsedName };
}

function readEvidence(raw: unknown, unknown: string[]): HqAgentEvidence[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    addUnique(unknown, 'evidence');
    return [];
  }
  const list: HqAgentEvidence[] = [];
  for (const item of raw) {
    if (!isRecord(item)) {
      addUnique(unknown, 'evidence');
      continue;
    }
    const label = readTrimmedString(item.label);
    if (!label) {
      addUnique(unknown, 'evidence');
      continue;
    }
    const ref = readTrimmedString(item.ref);
    list.push(ref ? { label, ref } : { label });
  }
  return list;
}

function readUnknownList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const list: string[] = [];
  for (const item of raw) {
    const cleaned = readTrimmedString(item);
    if (cleaned) addUnique(list, cleaned);
  }
  return list;
}

function cloneEvent(event: HqAgentEvent): HqAgentEvent {
  const copy: HqAgentEvent = {
    v: 1,
    id: event.id,
    at: event.at,
    source: { kind: event.source.kind, name: event.source.name },
    task: event.task,
    state: event.state,
    evidence: event.evidence.map((item) => (item.ref !== undefined ? { label: item.label, ref: item.ref } : { label: item.label })),
    unknown: [...event.unknown],
  };
  if (event.next !== undefined) copy.next = event.next;
  return copy;
}

/**
 * Validates and normalizes an untrusted event payload into a v1 HqAgentEvent.
 * Missing or unrecognised state, source or time becomes `'unknown'` and is
 * recorded in `unknown`, never guessed.
 */
export function readHqAgentEvent(raw: unknown): ReadHqAgentEventResult {
  if (!isRecord(raw)) return { ok: false, reason: 'EVENT_NOT_OBJECT' };
  if (raw.v !== 1) return { ok: false, reason: 'EVENT_UNSUPPORTED_VERSION' };
  const id = readTrimmedString(raw.id);
  if (!id) return { ok: false, reason: 'EVENT_INVALID_ID' };

  const unknown = readUnknownList(raw.unknown);

  const at = typeof raw.at === 'string' && parseHqAgentEventTime(raw.at) !== null ? raw.at : 'unknown';
  if (at === 'unknown') addUnique(unknown, 'time');

  const source = readSource(raw.source, unknown);

  const task = readTrimmedString(raw.task) ?? 'unknown';
  if (task === 'unknown') addUnique(unknown, 'task');

  let state: HqAgentState = 'unknown';
  if (typeof raw.state === 'string' && STATE_SET.has(raw.state)) {
    state = raw.state as HqAgentState;
  }
  if (state === 'unknown') addUnique(unknown, 'state');

  const evidence = readEvidence(raw.evidence, unknown);

  const hasMeasuredEvidence = source.kind === 'measured' && evidence.length > 0;
  if (state === 'done' && !hasMeasuredEvidence) {
    addUnique(unknown, 'evidence');
  }

  const event: HqAgentEvent = {
    v: 1,
    id,
    at,
    source,
    task,
    state,
    evidence,
    unknown,
  };

  if (raw.next !== undefined) {
    if (typeof raw.next === 'string' && NEXT_SET.has(raw.next)) {
      event.next = raw.next as HqAgentNext;
    } else {
      addUnique(unknown, 'next');
    }
  }

  return { ok: true, event };
}

function shouldReplace(existing: HqAgentEvent, candidate: HqAgentEvent): boolean {
  const existingMs = parseHqAgentEventTime(existing.at);
  const candidateMs = parseHqAgentEventTime(candidate.at);
  if (existingMs !== null && candidateMs !== null) return candidateMs >= existingMs;
  if (existingMs === null && candidateMs !== null) return true;
  if (existingMs !== null && candidateMs === null) return false;
  return true;
}

/**
 * Drops duplicate event ids (newest valid `at` wins per id; ties keep the
 * later entry) and returns a new array sorted ascending by time, with
 * `'unknown'` timestamps placed last.
 */
export function mergeHqAgentEvents(list: readonly HqAgentEvent[]): HqAgentEvent[] {
  const byId = new Map<string, HqAgentEvent>();
  for (const item of list) {
    const prev = byId.get(item.id);
    if (!prev || shouldReplace(prev, item)) {
      byId.set(item.id, cloneEvent(item));
    }
  }
  return Array.from(byId.values()).sort((a, b) => {
    const aMs = parseHqAgentEventTime(a.at);
    const bMs = parseHqAgentEventTime(b.at);
    if (aMs !== null && bMs !== null) {
      return aMs !== bMs ? aMs - bMs : a.id.localeCompare(b.id);
    }
    if (aMs !== null) return -1;
    if (bMs !== null) return 1;
    return a.id.localeCompare(b.id);
  });
}

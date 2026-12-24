/**
 * HQ agent event format, version 1.
 * Pure TypeScript: no React, no DOM, no network.
 *
 * Parsing proves the shape of an event, never its truth.
 * An event cannot grant itself `'measured'` status; only the caller knows which
 * source names it reads from and trusts via `options.trustedMeasuredSources`.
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

export type HqAgentUnknownKey =
  | 'time'
  | 'source'
  | 'task'
  | 'state'
  | 'evidence'
  | 'unknown_list'
  | 'next'
  | 'conflict';

export interface ReadHqAgentEventOptions {
  /** Source names the caller itself reads from and trusts for `'measured'` events. */
  readonly trustedMeasuredSources?: readonly string[];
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

export const HQ_AGENT_UNKNOWN_KEYS: readonly HqAgentUnknownKey[] = Object.freeze([
  'time',
  'source',
  'task',
  'state',
  'evidence',
  'unknown_list',
  'next',
  'conflict',
]);

/** Short ko/en labels for every unknown key emitted by this module. */
export const HQ_AGENT_UNKNOWN_LABELS: Readonly<
  Record<HqAgentUnknownKey, Readonly<Record<HqAgentLang, string>>>
> = Object.freeze({
  time: Object.freeze({ ko: '기록 시각', en: 'Event time' }),
  source: Object.freeze({ ko: '출처', en: 'Source' }),
  task: Object.freeze({ ko: '작업 내용', en: 'Task' }),
  state: Object.freeze({ ko: '상태', en: 'State' }),
  evidence: Object.freeze({ ko: '근거', en: 'Evidence' }),
  unknown_list: Object.freeze({ ko: '모르는 항목 목록', en: 'Unknown list' }),
  next: Object.freeze({ ko: '다음 행동', en: 'Next action' }),
  conflict: Object.freeze({ ko: '기록 충돌', en: 'Conflicting records' }),
});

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

function buildTrustedMeasuredSources(options?: ReadHqAgentEventOptions): ReadonlySet<string> {
  const trusted = new Set<string>();
  if (!options?.trustedMeasuredSources) return trusted;
  for (const entry of options.trustedMeasuredSources) {
    if (typeof entry === 'string' && readTrimmedString(entry) !== null) {
      trusted.add(entry);
    }
  }
  return trusted;
}

function readSource(
  raw: unknown,
  unknown: string[],
  trustedMeasuredSources: ReadonlySet<string>
): HqAgentSource {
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
  }
  if (
    kind === 'measured' &&
    (parsedName === null || raw.name !== parsedName || !trustedMeasuredSources.has(parsedName))
  ) {
    kind = 'self_reported';
    addUnique(unknown, 'source');
  }
  return { kind, name: parsedName ?? 'unknown' };
}

function readEvidence(raw: unknown, unknown: string[]): HqAgentEvidence[] {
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
  if (!Array.isArray(raw)) return ['unknown_list'];
  const list: string[] = [];
  let sawBlankString = false;
  for (const item of raw) {
    if (typeof item !== 'string') {
      addUnique(list, 'unknown_list');
      continue;
    }
    const cleaned = readTrimmedString(item);
    if (cleaned) addUnique(list, cleaned);
    else sawBlankString = true;
  }
  if (raw.length > 0 && list.length === 0 && sawBlankString) {
    addUnique(list, 'unknown_list');
  }
  return list;
}

function cloneEvidenceItem(item: HqAgentEvidence): HqAgentEvidence {
  return item.ref !== undefined ? { label: item.label, ref: item.ref } : { label: item.label };
}

function cloneEvent(event: HqAgentEvent): HqAgentEvent {
  const copy: HqAgentEvent = {
    v: 1,
    id: event.id,
    at: event.at,
    source: { kind: event.source.kind, name: event.source.name },
    task: event.task,
    state: event.state,
    evidence: event.evidence.map(cloneEvidenceItem),
    unknown: [...event.unknown],
  };
  if (event.next !== undefined) copy.next = event.next;
  return copy;
}

/**
 * Validates and normalizes the shape of an untrusted event payload into a v1 HqAgentEvent.
 * Missing or unrecognised fields are recorded in `unknown`, never guessed.
 * A raw event claiming `source.kind: 'measured'` whose name is not in
 * `options.trustedMeasuredSources` is downgraded to `'self_reported'` with `'source'`
 * added to `unknown`. Without options, nothing is read as `'measured'`.
 */
export function readHqAgentEvent(raw: unknown, options?: ReadHqAgentEventOptions): ReadHqAgentEventResult {
  if (!isRecord(raw)) return { ok: false, reason: 'EVENT_NOT_OBJECT' };
  if (raw.v !== 1) return { ok: false, reason: 'EVENT_UNSUPPORTED_VERSION' };
  const id = readTrimmedString(raw.id);
  if (!id) return { ok: false, reason: 'EVENT_INVALID_ID' };

  const trustedMeasuredSources = buildTrustedMeasuredSources(options);
  const unknown = readUnknownList(raw.unknown);

  const at = typeof raw.at === 'string' && parseHqAgentEventTime(raw.at) !== null ? raw.at : 'unknown';
  if (at === 'unknown') addUnique(unknown, 'time');

  const source = readSource(raw.source, unknown, trustedMeasuredSources);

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

  if (typeof raw.next === 'string' && NEXT_SET.has(raw.next)) {
    event.next = raw.next as HqAgentNext;
  } else {
    addUnique(unknown, 'next');
  }

  return { ok: true, event };
}

/** Stable event identity combining source name and event id (never id alone). */
export function hqAgentEventKey(event: Pick<HqAgentEvent, 'source' | 'id'>): string {
  return JSON.stringify([event.source.name, event.id]);
}

function evidenceKey(item: HqAgentEvidence): string {
  return JSON.stringify([item.label, item.ref ?? null]);
}

function hasSameEvidence(a: readonly HqAgentEvidence[], b: readonly HqAgentEvidence[]): boolean {
  const aKeys = new Set(a.map(evidenceKey));
  const bKeys = new Set(b.map(evidenceKey));
  if (aKeys.size !== bKeys.size) return false;
  for (const key of aKeys) {
    if (!bKeys.has(key)) return false;
  }
  return true;
}

function mergeEvidence(
  first: readonly HqAgentEvidence[],
  second: readonly HqAgentEvidence[]
): HqAgentEvidence[] {
  const seen = new Set<string>();
  const merged: HqAgentEvidence[] = [];
  for (const item of [...first, ...second]) {
    const key = evidenceKey(item);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(cloneEvidenceItem(item));
  }
  return merged;
}

function compareEventTime(prev: HqAgentEvent, curr: HqAgentEvent): 'newer' | 'older' | 'tie' {
  const prevMs = parseHqAgentEventTime(prev.at);
  const currMs = parseHqAgentEventTime(curr.at);
  if (prevMs !== null && currMs !== null) {
    if (currMs > prevMs) return 'newer';
    if (currMs < prevMs) return 'older';
    return 'tie';
  }
  if (prevMs === null && currMs !== null) return 'newer';
  if (prevMs !== null && currMs === null) return 'older';
  return 'tie';
}

const SOURCE_TRUST_RANK: Readonly<Record<HqAgentSourceKind, number>> = Object.freeze({
  unknown: 0,
  not_connected: 1,
  staged: 2,
  self_reported: 3,
  measured: 4,
});

function lessTrustedSourceKind(a: HqAgentSourceKind, b: HqAgentSourceKind): HqAgentSourceKind {
  return SOURCE_TRUST_RANK[a] <= SOURCE_TRUST_RANK[b] ? a : b;
}

function hasSameStringSet(a: readonly string[], b: readonly string[]): boolean {
  const aSet = new Set(a);
  const bSet = new Set(b);
  if (aSet.size !== bSet.size) return false;
  for (const entry of aSet) {
    if (!bSet.has(entry)) return false;
  }
  return true;
}

function mergeConflict(prev: HqAgentEvent, curr: HqAgentEvent): HqAgentEvent {
  const unknown: string[] = [];
  for (const key of prev.unknown) addUnique(unknown, key);
  for (const key of curr.unknown) addUnique(unknown, key);
  addUnique(unknown, 'conflict');

  const merged: HqAgentEvent = {
    v: 1,
    id: curr.id,
    at: curr.at,
    source: {
      kind: lessTrustedSourceKind(prev.source.kind, curr.source.kind),
      name: curr.source.name,
    },
    task: curr.task,
    state: prev.state === curr.state ? prev.state : 'unknown',
    evidence: mergeEvidence(prev.evidence, curr.evidence),
    unknown,
  };
  if (prev.next !== undefined && prev.next === curr.next) {
    merged.next = curr.next;
  } else {
    addUnique(unknown, 'next');
  }
  return merged;
}

/**
 * Merges events keyed by `hqAgentEventKey` (source name + id).
 * A strictly newer valid timestamp wins without inheriting older evidence.
 * When two events share the same key and time and disagree on state, evidence,
 * task, next, source.kind, or unknown list, both facts are kept: `state` becomes
 * `'unknown'` only when states differ, the less trusted `source.kind` wins
 * (`unknown < not_connected < staged < self_reported < measured`), `evidence`
 * and `unknown` are merged without duplicates, `'conflict'` is always added,
 * and a missing or disagreeing `next` is omitted with `'next'` added to `unknown`.
 * Returns a new array sorted ascending by time, with `'unknown'` timestamps last.
 */
export function mergeHqAgentEvents(list: readonly HqAgentEvent[]): HqAgentEvent[] {
  const byKey = new Map<string, HqAgentEvent>();
  for (const item of list) {
    const key = hqAgentEventKey(item);
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, cloneEvent(item));
      continue;
    }
    const cmp = compareEventTime(prev, item);
    if (cmp === 'newer') {
      byKey.set(key, cloneEvent(item));
    } else if (cmp === 'tie') {
      const conflicts =
        prev.state !== item.state ||
        !hasSameEvidence(prev.evidence, item.evidence) ||
        prev.task !== item.task ||
        prev.next !== item.next ||
        prev.source.kind !== item.source.kind ||
        !hasSameStringSet(prev.unknown, item.unknown) ||
        prev.unknown.includes('conflict') ||
        item.unknown.includes('conflict');
      byKey.set(key, conflicts ? mergeConflict(prev, item) : cloneEvent(item));
    }
  }
  return Array.from(byKey.values()).sort((a, b) => {
    const aMs = parseHqAgentEventTime(a.at);
    const bMs = parseHqAgentEventTime(b.at);
    if (aMs !== null && bMs !== null) {
      return aMs !== bMs
        ? aMs - bMs
        : a.id.localeCompare(b.id) || a.source.name.localeCompare(b.source.name);
    }
    if (aMs !== null) return -1;
    if (bMs !== null) return 1;
    return a.id.localeCompare(b.id) || a.source.name.localeCompare(b.source.name);
  });
}

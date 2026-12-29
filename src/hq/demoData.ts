/**
 * Pure copy and synthetic staged events for /hq/?view=demo.
 * Every step is read through `readHqAgentEvent` so the demo renders the exact
 * v1 event format with honest unknown markers and zero network calls.
 */
import type { HqLang } from './hqCopy.ts';
import {
  HQ_AGENT_UNKNOWN_KEYS,
  HQ_AGENT_UNKNOWN_LABELS,
  parseHqAgentEventTime,
  readHqAgentEvent,
} from '../shared/hqAgentEvent.ts';
import type { HqAgentEvent } from '../shared/hqAgentEvent.ts';

export type DemoDecision = 'pending' | 'approved' | 'declined';
export type DemoStepNumber = 1 | 2 | 3 | 4 | 5;
export type DemoStepKey = 'started' | 'failed' | 'retrying' | 'approval' | 'pending' | 'done' | 'declined';

export const DEMO_STEP_COUNT = 5;
export const DEMO_ESTIMATED_SECONDS = 90;

function buildDemoUnknownLabels(
  lang: HqLang,
  extra: Readonly<Record<string, string>>
): Readonly<Record<string, string>> {
  const shared = Object.fromEntries(
    HQ_AGENT_UNKNOWN_KEYS.map((key) => [key, HQ_AGENT_UNKNOWN_LABELS[key][lang]])
  );
  return Object.freeze({ ...extra, ...shared });
}

export interface DemoCopy {
  readonly banner: string;
  readonly shortBanner: string;
  readonly wordlessToggle: string;
  readonly wordlessActive: string;
  readonly prev: string;
  readonly next: string;
  readonly approve: string;
  readonly decline: string;
  readonly connectCta: string;
  readonly whoLabel: string;
  readonly whatLabel: string;
  readonly whenLabel: string;
  readonly evidenceLabel: string;
  readonly unknownLabel: string;
  readonly actionLabel: string;
  readonly evidenceEmpty: string;
  readonly unknownEmpty: string;
  readonly taskName: string;
  readonly sourceName: string;
  readonly stepTitles: Readonly<Record<DemoStepKey, string>>;
  readonly actionSentences: Readonly<Record<DemoStepKey, string>>;
  readonly unknownLabels: Readonly<Record<string, string>>;
  readonly evidenceNotes: Readonly<Record<'failed' | 'retryChange' | 'retryBasis' | 'approval' | 'done' | 'declined', string>>;
  readonly progressAria: string;
  readonly unreachedLabel: string;
  readonly demoSymbolAria: string;
  readonly clockAria: string;
  readonly evidenceAria: string;
  readonly unknownAria: string;
  readonly actionAria: string;
}

export const DEMO_COPY: Readonly<Record<HqLang, DemoCopy>> = Object.freeze({
  en: Object.freeze({
    shortBanner: 'Demo',
    banner: 'Demo · made-up data',
    wordlessToggle: 'Show icons instead of text',
    wordlessActive: 'Showing symbols and numbers',
    prev: 'Previous',
    next: 'Next',
    approve: 'Approve',
    decline: 'Decline',
    connectCta: 'Connect your AI',
    whoLabel: 'Who',
    whatLabel: 'What',
    whenLabel: 'When',
    evidenceLabel: 'Evidence',
    unknownLabel: 'Not known',
    actionLabel: 'What you can do now',
    evidenceEmpty: 'None recorded yet',
    unknownEmpty: 'None listed',
    taskName: 'Draft the Tuesday newsletter outline',
    sourceName: 'Sample Helper',
    stepTitles: Object.freeze({
      started: 'Started',
      failed: 'Failed',
      retrying: 'Retrying (demo)',
      approval: 'Waiting for approval',
      pending: 'Waiting for a choice',
      done: 'Approved in the demo',
      declined: 'Stopped (declined)',
    }),
    actionSentences: Object.freeze({
      started: 'You can wait here or move to the next step.',
      failed: 'Check for missing notes before moving to the demo retry step.',
      retrying: 'Review who retried, what changed, and what it is based on (all demo), then move on.',
      approval: 'Press Approve or Decline to pick the ending. Nothing is sent anywhere.',
      pending: 'Go back to step 4 and press Approve or Decline.',
      done: 'This walkthrough is complete. Move to the connect page when ready.',
      declined: 'You declined, so the task stopped. Go back to change your choice or visit the connect page.',
    }),
    unknownLabels: buildDemoUnknownLabels('en', {
      progress: 'How far along the draft is',
      cause: 'The exact reason the step stopped',
      retry_result: 'Whether the retried draft matches what was intended',
      external_impact: 'How the final message looks to readers',
      decision: 'Whether Approve or Decline was chosen',
      after_stop: 'Whether this task will be tried again later',
    }),
    evidenceNotes: Object.freeze({
      failed: 'Sample note: reference file name missing',
      retryChange: 'Demo change (Sample Helper): added the missing reference file name and re-drafted the outline',
      retryBasis: 'Demo evidence: retried based on the step 2 note (missing reference file name)',
      approval: 'Sample note: revised outline ready for review',
      done: 'Demo evidence: Approve was pressed in this demo',
      declined: 'Sample note: stopped after Decline was pressed',
    }),
    progressAria: 'Demo progress',
    unreachedLabel: 'Not reached yet',
    demoSymbolAria: 'Demo · made-up data',
    clockAria: 'Event time',
    evidenceAria: 'Evidence items',
    unknownAria: 'Unknown items',
    actionAria: 'Available action',
  }),
  ko: Object.freeze({
    shortBanner: '시연',
    banner: '시연 · 가짜 자료',
    wordlessToggle: '글 대신 기호로 보기',
    wordlessActive: '기호와 숫자 표시 중',
    prev: '이전',
    next: '다음',
    approve: '승인',
    decline: '거절',
    connectCta: 'AI 연결하기',
    whoLabel: '누가',
    whatLabel: '무엇을',
    whenLabel: '언제',
    evidenceLabel: '근거',
    unknownLabel: '아직 모르는 것',
    actionLabel: '지금 할 수 있는 일',
    evidenceEmpty: '아직 기록된 근거가 없습니다',
    unknownEmpty: '표시된 항목 없음',
    taskName: '화요일 주간 소식지 초안 정리',
    sourceName: '샘플 도우미',
    stepTitles: Object.freeze({
      started: '시작함',
      failed: '실패함',
      retrying: '다시 시도함 (시연)',
      approval: '승인 대기',
      pending: '선택 대기',
      done: '시연에서 승인함',
      declined: '거절되어 멈춤',
    }),
    actionSentences: Object.freeze({
      started: '잠시 기다리거나 다음 단계로 넘어갈 수 있습니다.',
      failed: '빠진 자료가 있는지 살핀 뒤 시연용 다시 시도 단계로 가 보세요.',
      retrying: '누가 무엇을 바꿨고 어떤 근거를 썼는지(모두 시연용) 확인한 뒤 다음으로 넘어가세요.',
      approval: '승인이나 거절을 눌러 결과를 확인하세요. 아무 곳에도 전송되지 않습니다.',
      pending: '4단계로 돌아가 승인이나 거절을 눌러 주세요.',
      done: '시연을 모두 살펴보았습니다. 준비되면 AI 연결 화면으로 이동할 수 있습니다.',
      declined: '요청을 거절해 작업이 멈췄습니다. 이전으로 돌아가 바꾸거나 연결 화면으로 이동할 수 있습니다.',
    }),
    unknownLabels: buildDemoUnknownLabels('ko', {
      progress: '초안이 얼마나 진행되었는지',
      cause: '실패한 정확한 원인',
      retry_result: '다시 시도한 결과가 의도한 내용과 맞는지',
      external_impact: '받는 사람 화면에서 어떻게 보일지',
      decision: '승인과 거절 중 무엇을 골랐는지',
      after_stop: '멈춘 뒤 다시 시도할지 여부',
    }),
    evidenceNotes: Object.freeze({
      failed: '예시 메모: 참고 파일 이름 빠짐',
      retryChange: '시연용 변경 (샘플 도우미): 빠진 참고 파일 이름을 넣고 초안을 다시 정리함',
      retryBasis: '시연용 근거: 2단계 메모(참고 파일 이름 빠짐)를 바탕으로 다시 시도함',
      approval: '예시 메모: 수정된 초안 확인 대기',
      done: '시연용 근거: 이 시연에서 승인 버튼 눌림',
      declined: '예시 메모: 이 시연에서 거절 버튼을 눌러 멈춤',
    }),
    progressAria: '시연 진행 단계',
    unreachedLabel: '아직 가지 않음',
    demoSymbolAria: '시연 · 가짜 자료',
    clockAria: '기록 시각',
    evidenceAria: '근거 수',
    unknownAria: '아직 모르는 항목 수',
    actionAria: '할 수 있는 일',
  }),
});

export interface DemoStepRecord {
  readonly number: DemoStepNumber;
  readonly key: DemoStepKey;
  readonly raw: Record<string, unknown>;
  readonly event: HqAgentEvent;
}

export function buildDemoRawEvent(step: DemoStepNumber, decision: DemoDecision, lang: HqLang): Record<string, unknown> {
  const t = DEMO_COPY[lang];
  const base = {
    v: 1,
    source: { kind: 'staged', name: t.sourceName },
    task: t.taskName,
  };
  if (step === 1) {
    return {
      ...base,
      id: 'demo-step-1',
      at: '2026-01-01T09:00:00Z',
      state: 'started',
      evidence: [],
      unknown: ['progress'],
      next: 'wait',
    };
  }
  if (step === 2) {
    return {
      ...base,
      id: 'demo-step-2',
      at: '2026-01-01T09:00:25Z',
      state: 'failed',
      evidence: [{ label: t.evidenceNotes.failed }],
      unknown: ['cause'],
      next: 'retry',
    };
  }
  if (step === 3) {
    return {
      ...base,
      id: 'demo-step-3',
      at: '2026-01-01T09:00:50Z',
      state: 'working',
      evidence: [
        { label: t.evidenceNotes.retryChange },
        { label: t.evidenceNotes.retryBasis },
      ],
      unknown: ['retry_result'],
      next: 'wait',
    };
  }
  if (step === 4) {
    return {
      ...base,
      id: 'demo-step-4',
      at: '2026-01-01T09:01:10Z',
      state: 'needs_approval',
      evidence: [{ label: t.evidenceNotes.approval }],
      unknown: ['external_impact'],
      next: 'approve',
    };
  }
  if (decision === 'pending') {
    return {
      ...base,
      id: 'demo-step-5-pending',
      at: 'unknown',
      state: 'unknown',
      evidence: [],
      unknown: ['decision'],
      next: 'approve',
    };
  }
  if (decision === 'declined') {
    return {
      ...base,
      id: 'demo-step-5-declined',
      at: '2026-01-01T09:01:30Z',
      state: 'stopped',
      evidence: [{ label: t.evidenceNotes.declined }],
      unknown: ['after_stop'],
      next: 'none',
    };
  }
  return {
    ...base,
    id: 'demo-step-5-done',
    at: '2026-01-01T09:01:30Z',
    state: 'done',
    evidence: [{ label: t.evidenceNotes.done }],
    unknown: [],
    next: 'none',
  };
}

/**
 * Keeps the parser invariant intact while avoiding showing both demo evidence
 * ("시연용 근거") and "근거" under "아직 모르는 것" on the approved demo screen.
 */
export function getDemoVisibleUnknowns(event: HqAgentEvent): string[] {
  if (event.source.kind === 'staged' && event.state === 'done' && event.evidence.length > 0) {
    return event.unknown.filter((key) => key !== 'evidence');
  }
  return [...event.unknown];
}

export function resolveDemoStep(step: DemoStepNumber, decision: DemoDecision, lang: HqLang): DemoStepRecord {
  const raw = buildDemoRawEvent(step, decision, lang);
  const parsed = readHqAgentEvent(raw);
  if (!parsed.ok) {
    throw new Error(`DEMO_EVENT_INVALID:${parsed.reason}`);
  }
  const key: DemoStepKey =
    step === 1
      ? 'started'
      : step === 2
        ? 'failed'
        : step === 3
          ? 'retrying'
          : step === 4
            ? 'approval'
            : decision === 'pending'
              ? 'pending'
              : decision === 'declined'
                ? 'declined'
                : 'done';
  return { number: step, key, raw, event: parsed.event };
}

/** Deterministic HH:MM formatter from a valid ISO timestamp; returns `'?'` when unknown or invalid. */
export function formatDemoTime(at: string): string {
  if (parseHqAgentEventTime(at) === null) return '?';
  return at.slice(11, 16);
}

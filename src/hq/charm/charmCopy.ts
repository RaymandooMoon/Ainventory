/**
 * Charm view copy, English default with Korean pairs. Every key exists in both
 * languages (checked by tests/unit/hqCharmModel.test.ts). `{name}` style
 * placeholders are filled by fillCharmCopy.
 */
import type { HqLang } from '../hqCopy.ts';
import type { CharmMood, CharmReaction, CharmState } from './charmModel.ts';

const EN = {
  back: 'Back',
  wholeOffice: 'Whole office',
  subtitle: '{tasks} requests and suggestions sent · {streak}-day streak',
  approvalTitle: 'Approval needed',
  approve: 'Approve',
  notNow: 'Not now',
  decline: 'Decline',
  decideRole: 'Only owners and managers can decide this.',
  approvalMayBeCut: 'This text is long, so its end may be missing. Decline it and have your AI ask again in fewer words.',
  decideDone: 'Someone already decided this one.',
  decideFailed: 'That didn’t go through. Try again in a moment.',
  refresh: 'Refresh',
  retry: 'Try again',
  refreshFailed: 'Couldn’t refresh right now. Showing the last loaded view.',
  fidget: 'Pop the bubbles while you think',
  lookTitle: 'Why this look',
  lookNone: 'No look yet. Ask your AI to pick one.',
  nextLook: 'Next level',
  tasksLeft: 'About {n} more requests or suggestions',
  progressBarLabel: 'Level {level} progress',
  officeBack: 'Back to one AI',
  officeHint: 'Tap an AI to see it up close.',
  activity: 'Activity',
  activityEmpty: 'No activity recorded yet.',
  activityForbidden: 'Only owners and managers can view activity.',
  pastWork: 'Past work',
  pastWorkNotice: 'Written by the AI itself; the times are when its reports arrived, in Korean time (KST). Deleted after 90 days.',
  pastWorkEmpty: 'No past work has been reported yet.',
  pastWorkLoadFailed: 'Couldn’t load past work right now.',
  pastWorkMore: 'Show more',
  pastWorkMoreFailed: 'Couldn’t load older work.',
  pastWorkNoNote: 'Untitled work',
  pastWorkRange: '{start} to {end}',
  pastWorkInProgress: '{start}, no end reported yet',
  pastWorkStatusBlocked: 'Blocked',
  pastWorkStatusNext: 'Moved on to the next task',
  pastWorkAiResult: 'AI report: {text}',
  pastWorkNoResult: 'No result was given.',
  hint: 'Swipe to switch AI · Pinch to see the whole office · Hold to say hi',
  spentToday: '${n} today',
  bubbleAlert: 'Something went wrong. Can you take a look?',
  bubbleWorking: 'On it.',
  bubbleBreak: 'Grabbing a coffee.',
  bubbleSpike: 'I spent more than usual today.',
  bubblePet: 'Hehe. Thanks.',
  bubbleShake: 'Whoa!',
  tiltOn: 'Turn on tilt',
  signIn: 'Sign in to see your AI team.',
  signInGoogle: 'Sign in with Google',
  backToConnect: 'Back to connect page',
  closed: 'The Mooncrew beta isn’t open yet.',
  noAgents: 'Add an AI first, then come back here.',
  loadFailed: 'Something went wrong. Try again in a moment.',
  actApprovalRequest: 'Asked for approval',
  actAppearance: 'Picked a new look',
  actOther: 'Did some work',
  surfaceLabel: 'Screen size',
  phoneMode: 'Phone',
  watchMode: 'Watch',
  viewToggleLabel: 'Preview screen size',
  smallerScreens: 'Smaller screens',
  watchStageHint: 'Web preview only. Watch tiles and home widgets aren’t available yet.',
  watchPreviewLabel: 'Watch tile preview for {name}: {state}',
  widgetPreviewLabel: 'Home widget preview for {name}',
  packDimensions: 'Pack v{v} · {dim}',
  packSize: 'Pack v{v} · {kb} KB',
  packUnavailable: 'Pack check needed',
  widgetWaiting: '{name} · {n} waiting',
  widgetState: '{name} · {state}',
  todayLabel: 'Today (UTC)',
  spendNormal: 'Normal',
  spendHigh: 'Higher than usual',
  spendNone: 'No usage reported',
  lookShort: 'Level',
  streakShort: '{n}-day streak',
  percentLabel: '{n}%',
} as const;

export type CharmCopyKey = keyof typeof EN;

const KO: Record<CharmCopyKey, string> = {
  back: '뒤로',
  wholeOffice: '사무실 전체',
  subtitle: 'AI가 보낸 요청과 제안 {tasks}건 · {streak}일 연속',
  approvalTitle: '승인이 필요합니다',
  approve: '승인',
  notNow: '나중에',
  decline: '거절',
  decideRole: '소유자와 매니저만 결정할 수 있습니다.',
  approvalMayBeCut: '글이 길어서 끝이 잘렸을 수 있습니다. 거절하고 AI에게 짧게 다시 요청하게 해 주세요.',
  decideDone: '이미 다른 사람이 결정했습니다.',
  decideFailed: '처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요.',
  refresh: '새로고침',
  retry: '다시 시도',
  refreshFailed: '새로 불러오지 못했어요. 마지막 화면을 유지해요.',
  fidget: '고민하는 동안 방울을 터뜨려 보세요',
  lookTitle: '이 옷을 고른 이유',
  lookNone: '아직 고른 옷이 없습니다. AI에게 골라 달라고 해 보세요.',
  nextLook: '다음 레벨까지',
  tasksLeft: '요청이나 제안 약 {n}건 더',
  progressBarLabel: '레벨 {level} 진행률',
  officeBack: 'AI 한 명 보기',
  officeHint: 'AI를 누르면 가까이서 볼 수 있습니다.',
  activity: '활동',
  activityEmpty: '아직 기록된 활동이 없어요.',
  activityForbidden: '소유자와 매니저만 활동 기록을 볼 수 있어요.',
  pastWork: '지난 일',
  pastWorkNotice: 'AI가 직접 적은 기록이고, 시각은 보고가 도착한 한국 시간입니다. 90일 뒤에 지워집니다.',
  pastWorkEmpty: '아직 보고된 지난 일이 없습니다.',
  pastWorkLoadFailed: '지난 일을 불러오지 못했어요.',
  pastWorkMore: '더 보기',
  pastWorkMoreFailed: '더 오래된 일을 불러오지 못했어요.',
  pastWorkNoNote: '내용 없음',
  pastWorkRange: '{start} ~ {end}',
  pastWorkInProgress: '{start} ~ 끝 보고 전',
  pastWorkStatusBlocked: '막힘',
  pastWorkStatusNext: '다음 일로 넘어감',
  pastWorkAiResult: 'AI 보고: {text}',
  pastWorkNoResult: '결과를 적지 않았습니다.',
  hint: '옆으로 밀어 AI 바꾸기 · 두 손가락을 모아 사무실 전체 보기 · 길게 눌러 인사하기',
  spentToday: '오늘 ${n}',
  bubbleAlert: '문제가 생겼어요. 한번 봐 주실래요?',
  bubbleWorking: '하는 중이에요.',
  bubbleBreak: '커피 한잔하고 올게요.',
  bubbleSpike: '오늘은 평소보다 많이 썼어요.',
  bubblePet: '헤헤, 고마워요.',
  bubbleShake: '앗!',
  tiltOn: '기울이기 켜기',
  signIn: 'AI 팀을 보려면 로그인하세요.',
  signInGoogle: 'Google로 로그인',
  backToConnect: '연결 화면으로 돌아가기',
  closed: 'Mooncrew 베타는 아직 열리지 않았습니다.',
  noAgents: '먼저 AI를 추가한 뒤 다시 와 주세요.',
  loadFailed: '문제가 생겼습니다. 잠시 뒤 다시 시도해 주세요.',
  actApprovalRequest: '승인을 요청함',
  actAppearance: '새 옷을 고름',
  actOther: '일을 함',
  surfaceLabel: '화면 크기',
  phoneMode: '휴대폰',
  watchMode: '워치',
  viewToggleLabel: '미리보기 화면 크기',
  smallerScreens: '작은 화면 미리보기',
  watchStageHint: '웹 미리보기예요. 워치 타일과 홈 위젯은 아직 쓸 수 없어요.',
  watchPreviewLabel: '{name} 워치 타일 미리보기: {state}',
  widgetPreviewLabel: '{name} 홈 위젯 미리보기',
  packDimensions: '팩 v{v} · {dim}',
  packSize: '팩 v{v} · {kb} KB',
  packUnavailable: '팩 확인 필요',
  widgetWaiting: '{name} · 대기 {n}건',
  widgetState: '{name} · {state}',
  todayLabel: '오늘 사용 (UTC)',
  spendNormal: '평소 수준',
  spendHigh: '평소보다 많음',
  spendNone: '보고된 사용량 없음',
  lookShort: '레벨 진행',
  streakShort: '{n}일 연속',
  percentLabel: '{n}%',
};

export const CHARM_COPY: Readonly<Record<HqLang, Readonly<Record<CharmCopyKey, string>>>> = Object.freeze({ en: EN, ko: KO });

const STATE_LABELS: Readonly<Record<HqLang, Readonly<Record<CharmState, string>>>> = Object.freeze({
  en: { APPROVAL_REQUEST: 'Needs you', ALERT: 'Needs a look', WORKING: 'Working', BREAK: 'On a break' },
  ko: { APPROVAL_REQUEST: '확인 필요', ALERT: '문제 있음', WORKING: '일하는 중', BREAK: '쉬는 중' },
});

const WATCH_STATE_LABELS: Readonly<Record<HqLang, Readonly<Record<CharmState, string>>>> = Object.freeze({
  en: { APPROVAL_REQUEST: 'WAIT', ALERT: 'CHECK', WORKING: 'WORK', BREAK: 'REST' },
  ko: { APPROVAL_REQUEST: '대기', ALERT: '확인', WORKING: '작업', BREAK: '휴식' },
});

export function charmStateLabel(lang: HqLang, state: CharmState): string {
  return STATE_LABELS[lang][state];
}

export function charmWatchStateLabel(lang: HqLang, state: CharmState): string {
  return WATCH_STATE_LABELS[lang][state];
}

export function fillCharmCopy(template: string, vars: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => (key in vars ? String(vars[key]) : match));
}

const ACTIVITY_KEYS: Readonly<Record<string, CharmCopyKey>> = Object.freeze({
  'approval.request': 'actApprovalRequest',
  'appearance.propose': 'actAppearance',
});

export function charmActivityLabel(lang: HqLang, action: string): string {
  return CHARM_COPY[lang][ACTIVITY_KEYS[action] ?? 'actOther'];
}

/** What the AI says in its speech bubble: a reaction first, then the approval title, then its mood. */
export function charmBubble(lang: HqLang, mood: CharmMood, reaction: CharmReaction): string {
  const t = CHARM_COPY[lang];
  if (reaction === 'pet') return t.bubblePet;
  if (reaction === 'shake') return t.bubbleShake;
  if (mood.pendingApproval) return mood.pendingApproval.title;
  if (mood.statusNote) return mood.statusNote;
  if (mood.state === 'ALERT') return t.bubbleAlert;
  if (mood.costSpike) return t.bubbleSpike;
  return mood.state === 'WORKING' ? t.bubbleWorking : t.bubbleBreak;
}

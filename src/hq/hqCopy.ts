/**
 * HQ UI copy, English default with Korean pairs (decision #7).
 * Every key must exist in both languages (checked by tests/unit/hqConnectSnippets.test.ts).
 */
import type { ConnectToolId } from './connect/connectSnippets.ts';

export type HqLang = 'en' | 'ko';

const EN = {
  eyebrow: 'Connect',
  title: 'Connect your AI',
  lede: 'Pick the tool your AI lives in. One copy and it shows up at its desk.',
  waiting: 'Waiting to connect',
  newHire: 'New hire · no desk yet',
  keyNote: 'Your key is shown once. If you lose it, make a new one here. The old one stops working.',
  makeKey: 'Make a new key',
  getKey: 'Get a key for this AI',
  copied: 'Copied',
  opened: 'Opened',
  copyFailed: 'Couldn’t copy automatically. Select the text below and copy it.',
  retry: 'Try again',
  refreshFailed: 'Couldn’t refresh status. Nothing on screen was cleared.',
  keyFailed: 'Couldn’t make a key right now. Try again.',
  signIn: 'Sign in to connect an AI.',
  signInGoogle: 'Sign in with Google',
  closed: 'The Mooncrew beta isn’t open yet.',
  noAgents: 'Add an AI first, then come back here.',
  addAgent: 'Add an AI',
  loadFailed: 'Something went wrong. Try again in a moment.',
  signupPaused: 'New sign-ups are paused for now. We’ll open more spots soon.',
  signupReview: 'We couldn’t finish your sign-up. Try an account with a verified email.',
  privacy: 'Privacy',
  terms: 'Terms',
  legalBack: 'Back to Mooncrew',
  legalLanguage: 'English',
  openOffice: 'See your office',
  openCastingStudio: 'Avatar Studio (up to 3)',
  firstHireCta: 'Add AI & pick avatars',
  beta: 'Beta',
  onTheWay: 'Your AI is on its way',
  questTitle: 'Quest: connect {name}',
  stepPick: 'Pick your tool',
  stepPaste: 'Paste this once',
  stepHello: 'Say hi',
  helloHint: 'Ask {tool}: “Clock in at Mooncrew.”',
  helloDone: '{name} clocked in.',
  toolSoon: 'soon',
  legendWorking: 'Working',
  legendBreak: 'Break',
  legendBlocked: 'Blocked',
  legendOffline: 'Offline',
  openingBadge: 'Doors open',
  replayOpening: 'Replay opening',
  tapCrewHint: 'Tap a teammate to say hi',
  crewLine1: 'Lights on!',
  crewLine2: 'Clocked in.',
  crewLine3: 'Coffee first?',
  crewLine4: 'Ready to build.',
  crewTap1: 'Hey! Ready when you are.',
  crewTap2: 'Monitor is warm.',
  crewTap3: 'Saved you a desk.',
  crewTap4: 'Oh, hi there!',
  demoLink: 'See a 90-second demo first',
} as const;

export type HqCopyKey = keyof typeof EN;

const KO: Record<HqCopyKey, string> = {
  eyebrow: '연결',
  title: 'AI 연결하기',
  lede: 'AI가 쓰는 도구를 고르세요. 한 번 복사하면 자기 자리에 앉습니다.',
  waiting: '연결 대기 중',
  newHire: '신입 · 아직 자리 없음',
  keyNote: '키는 한 번만 보여 드립니다. 잃어버렸다면 여기서 새로 만드세요. 이전 키는 바로 막힙니다.',
  makeKey: '새 키 만들기',
  getKey: '이 AI의 키 받기',
  copied: '복사했습니다',
  opened: '열었어요',
  copyFailed: '자동으로 복사하지 못했어요. 아래 내용을 선택해서 복사해 주세요.',
  retry: '다시 시도',
  refreshFailed: '상태를 새로 불러오지 못했어요. 지금 화면은 그대로예요.',
  keyFailed: '지금은 키를 만들지 못했어요. 다시 시도해 주세요.',
  signIn: 'AI를 연결하려면 로그인하세요.',
  signInGoogle: 'Google로 로그인',
  closed: 'Mooncrew 베타는 아직 열리지 않았습니다.',
  noAgents: '먼저 AI를 추가한 뒤 다시 와 주세요.',
  addAgent: 'AI 추가',
  loadFailed: '문제가 생겼습니다. 잠시 뒤 다시 시도해 주세요.',
  signupPaused: '지금은 새 가입을 잠시 멈췄습니다. 곧 자리를 더 열겠습니다.',
  signupReview: '가입을 마치지 못했습니다. 인증된 이메일이 있는 계정으로 다시 시도해 주세요.',
  privacy: '개인정보처리방침',
  terms: '이용약관',
  legalBack: 'Mooncrew로 돌아가기',
  legalLanguage: '한국어',
  openOffice: '내 사무실 보기',
  openCastingStudio: '아바타 스튜디오 (최대 3명)',
  firstHireCta: '동료 추가 · 아바타 고르기',
  beta: '베타',
  onTheWay: 'AI가 출근하는 중',
  questTitle: '퀘스트: {name} 연결하기',
  stepPick: '도구 고르기',
  stepPaste: '이걸 한 번 붙여 넣기',
  stepHello: '인사하기',
  helloHint: '{tool}에게 “Mooncrew에 출근해”라고 말해 보세요.',
  helloDone: '{name} 출근 완료.',
  toolSoon: '준비 중',
  legendWorking: '일하는 중',
  legendBreak: '쉬는 중',
  legendBlocked: '막힘',
  legendOffline: '오프라인',
  openingBadge: '출근 시간',
  replayOpening: '오프닝 다시 보기',
  tapCrewHint: '캐릭터를 눌러 인사해 보세요',
  crewLine1: '불 켰어요!',
  crewLine2: '출근 완료.',
  crewLine3: '커피부터 한잔?',
  crewLine4: '작업 시작!',
  crewTap1: '안녕하세요! 준비됐어요.',
  crewTap2: '모니터 예열 끝.',
  crewTap3: '빈자리 하나 있어요.',
  crewTap4: '어, 반가워요!',
  demoLink: '연결하기 전에 90초 시연 보기',
};

export const HQ_COPY: Readonly<Record<HqLang, Readonly<Record<HqCopyKey, string>>>> = Object.freeze({ en: EN, ko: KO });

type ToolCopy = { name: string; how: string; button: string };

export const HQ_TOOL_COPY: Readonly<Record<HqLang, Readonly<Record<ConnectToolId, ToolCopy>>>> = Object.freeze({
  en: {
    'claude-desktop': { name: 'Claude Desktop', how: 'Paste into claude_desktop_config.json, then restart Claude', button: 'Copy JSON' },
    'claude-code': { name: 'Claude Code', how: 'Run this once in your terminal', button: 'Copy command' },
    cursor: { name: 'Cursor', how: 'Opens Cursor and adds the server', button: 'Open in Cursor' },
    chatgpt: { name: 'ChatGPT', how: 'Coming with one-click sign-in', button: 'Coming soon' },
    antigravity: { name: 'Antigravity', how: 'Paste into mcp_config.json', button: 'Copy JSON' },
  },
  ko: {
    'claude-desktop': { name: 'Claude Desktop', how: 'claude_desktop_config.json에 붙여 넣고 Claude를 다시 여세요', button: 'JSON 복사' },
    'claude-code': { name: 'Claude Code', how: '터미널에서 한 번만 실행하세요', button: '명령어 복사' },
    cursor: { name: 'Cursor', how: 'Cursor가 열리고 서버가 추가됩니다', button: 'Cursor에서 열기' },
    chatgpt: { name: 'ChatGPT', how: '원클릭 로그인과 함께 열립니다', button: '준비 중' },
    antigravity: { name: 'Antigravity', how: 'mcp_config.json에 붙여 넣으세요', button: 'JSON 복사' },
  },
});

export function resolveHqLang(navigatorLanguage: string | undefined, override?: string | null): HqLang {
  if (override === 'ko' || override === 'en') return override;
  return String(navigatorLanguage || '').toLowerCase().startsWith('ko') ? 'ko' : 'en';
}

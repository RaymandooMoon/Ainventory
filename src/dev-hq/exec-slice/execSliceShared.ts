/** Module-level types and constants shared by the ExecSuiteSlicePage split. */
import '../devHq.css';
import './execSuiteSlice.css';
import type { SliceWeatherKind, SliceWeatherLevel } from './execAutonomousLife.ts';
import { type SliceAppEventKind, type SliceCameraPreset } from './execSuiteRenderer.ts';
import type { LiveIntegrationStatus } from './officeCanvasOverlays.ts';

export const QUICK_COMMAND_CHIPS: readonly { id: string; label: string; prompt: string }[] = [
  { id: 'pr', label: '열린 PR 분석', prompt: '현재 열린 GitHub PR과 최근 CI 상태를 요약하고 머지 리스크를 보고해줘.' },
  { id: 'qa', label: '가상 브라우저 QA', prompt: '라이브 페이지 DOM · 보안 헤더 · 모바일 레이아웃 QA 점검 후 보고해줘.' },
  { id: 'infra', label: 'GCP·CF 진단', prompt: 'Cloud Run 메모리·지연 시간과 Cloudflare Edge 응답 속도를 점검해줘.' },
  { id: 'stitch', label: 'Stitch 시안 점검', prompt: '현재 Google Stitch DESIGN.md와 최신 UI 시안 정합성을 확인해줘.' },
];

export interface AgentBrainModelOption {
  readonly id: string;
  readonly label: string;
  readonly labelEn?: string;
  readonly tier?: string;
}

export interface AgentBrainProfileState {
  readonly agentId: string;
  readonly modelId: string;
  readonly autonomyEnabled: boolean;
  readonly personaPrompt?: string;
}

export interface WorkerEngineQuotaState {
  readonly loggedIn: boolean;
  readonly tier: 'GREEN' | 'YELLOW' | 'RED' | 'UNPROBED' | 'OFFLINE';
  readonly fiveHourRemainingPct: number | null;
  readonly sevenDayRemainingPct: number | null;
  readonly resetLabel: string | null;
  readonly note: string | null;
}

export interface WorkerStatusState {
  readonly online: boolean;
  readonly workerId: string | null;
  readonly hostLabel: string | null;
  readonly mode: string;
  readonly activeJobId: string | null;
  readonly autoMergeEnabled: boolean;
  readonly engines: Readonly<Record<string, WorkerEngineQuotaState>>;
  readonly lastHeartbeatIso: string | null;
}

export const DEFAULT_BRAIN_MODELS: readonly AgentBrainModelOption[] = [
  { id: 'opencode:gemini-4-neon', label: 'OpenCode Ultra · Gemini 4 Neon (구독 OAuth)', labelEn: 'OpenCode Ultra · Gemini 4 Neon (OAuth subscription)', tier: 'subscription-oauth' },
  { id: 'opencode:gemini-4-carbon', label: 'OpenCode Ultra · Gemini 4 Carbon + Stitch (구독 OAuth)', labelEn: 'OpenCode Ultra · Gemini 4 Carbon + Stitch (OAuth subscription)', tier: 'subscription-oauth' },
  { id: 'opencode:gemini-4-hydrogen', label: 'OpenCode Ultra · Gemini 4 Hydrogen (구독 OAuth)', labelEn: 'OpenCode Ultra · Gemini 4 Hydrogen (OAuth subscription)', tier: 'subscription-oauth' },
  { id: 'codex:gpt-6.3-astra', label: 'Codex Business · GPT-6.3 Astra Fast (구독 OAuth)', labelEn: 'Codex Business · GPT-6.3 Astra Fast (OAuth subscription)', tier: 'subscription-oauth' },
  { id: 'claude:sonnet', label: 'Claude Pro · Sonnet (구독 OAuth)', labelEn: 'Claude Pro · Sonnet (OAuth subscription)', tier: 'subscription-oauth' },
  { id: 'claude:opus', label: 'Claude Pro · Opus (구독 OAuth)', labelEn: 'Claude Pro · Opus (OAuth subscription)', tier: 'subscription-oauth' },
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen (클라우드 폴백 · 균형)', labelEn: 'Gemini 4 Hydrogen (Cloud fallback · balanced)', tier: 'free-compatible' },
  { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash Lite (클라우드 폴백 · 초고속)', labelEn: 'Gemini 3.1 Flash Lite (Cloud fallback · fast)', tier: 'free-compatible' },
  { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash (클라우드 폴백 · 안정형)', labelEn: 'Gemini 2.5 Flash (Cloud fallback · stable)', tier: 'free-compatible' },
];

export function formatBrainModelLabel(
  model: AgentBrainModelOption,
  locale: 'ko' | 'en' = 'ko',
): string {
  if (locale !== 'en') return model.label;
  if (model.labelEn) return model.labelEn;
  return DEFAULT_BRAIN_MODELS.find((m) => m.id === model.id)?.labelEn ?? model.label;
}

export const DEFAULT_BRAIN_PROFILES: Record<string, AgentBrainProfileState> = {
  'exec-ceo': { agentId: 'exec-ceo', modelId: 'opencode:gemini-4-neon', autonomyEnabled: true },
  'exec-aro': { agentId: 'exec-aro', modelId: 'claude:sonnet', autonomyEnabled: true },
  'exec-cto': { agentId: 'exec-cto', modelId: 'codex:gpt-6.3-astra', autonomyEnabled: true },
  'dept-cto-stitch': { agentId: 'dept-cto-stitch', modelId: 'opencode:gemini-4-carbon', autonomyEnabled: true },
};

export const STUDIO_PREVIEW_STORAGE_KEY = 'spatial_ai_hq_studio_pack_v1';

export const PACK_PRESETS = [
  { key: 'invtry', label: 'iNVTRY HQ', url: '/office-packs/invtry-exec-pack.json' },
  { key: 'acme', label: 'ACME AI (고객사)', url: '/office-packs/acme-ai-studio-pack.json' },
] as const;

export const BOARDROOM_PRESETS: readonly { key: SliceCameraPreset; label: string }[] = [
  { key: 'ALL', label: '전체' },
  { key: 'TABLE', label: '회의 테이블' },
  { key: 'OLED', label: 'OLED 관제월' },
  { key: 'WINDOW', label: '창문·커튼' },
  { key: 'DOOR', label: '자동문' },
];

export const WEATHER_OPTIONS: readonly { key: SliceWeatherKind; label: string }[] = [
  { key: 'clear', label: '맑음' },
  { key: 'rain', label: '비' },
  { key: 'snow', label: '눈' },
  { key: 'yellow_dust', label: '황사' },
  { key: 'haze', label: '미세먼지' },
  { key: 'fog', label: '안개' },
  { key: 'thunderstorm', label: '뇌우' },
];

export const WEATHER_LEVEL_OPTIONS: readonly { level: SliceWeatherLevel; label: string }[] = [
  { level: 1, label: '약' },
  { level: 2, label: '중' },
  { level: 3, label: '강' },
];

export const TIME_PRESETS: readonly { hour: number; label: string }[] = [
  { hour: 9.5, label: '아침 09:30' },
  { hour: 13.5, label: '낮 13:30' },
  { hour: 17.8, label: '노을 17:48' },
  { hour: 21.5, label: '야간 21:30' },
];

export const APP_EVENTS: readonly { kind: SliceAppEventKind; label: string; highlight?: boolean }[] = [
  { kind: 'boardroom-council', label: '전 임원 대회의실 소집', highlight: true },
  { kind: 'meeting-laptop', label: '노트북 지참 회의 이동' },
  { kind: 'busy-sprint', label: '집중 업무(듀얼모니터)' },
  { kind: 'espresso-break', label: '커피 브레이크' },
  { kind: 'exec-huddle', label: '임원실 허들' },
];

export function createTenantDefaultIntegrations(
  repo = 'RaymandooMoon/Ainventory',
  siteUrl = 'https://ainvtry.com/',
  locale: 'ko' | 'en' = 'ko',
): Record<string, LiveIntegrationStatus> {
  const unread = locale === 'en' ? 'Unreadable' : '읽지 못함';
  return {
    github: {
      id: 'github',
      labelKo: 'GitHub PR/CI',
      status: 'idle',
      connection: 'unknown',
      connectionCheckedAtIso: null,
      ciStatus: 'unknown',
      summary: unread,
      metric: '–',
      updatedAtIso: null,
      externalUrl: `https://github.com/${repo}`,
    },
    antigravity: {
      id: 'antigravity',
      labelKo: '에이전트 작업 브리지',
      status: 'idle',
      connection: 'unknown',
      connectionCheckedAtIso: null,
      summary: unread,
      metric: '–',
      updatedAtIso: null,
      externalUrl: null,
    },
    stitch: {
      id: 'stitch',
      labelKo: 'Google Stitch',
      status: 'idle',
      connection: 'unknown',
      connectionCheckedAtIso: null,
      metaFileSource: null,
      metaFileDate: null,
      summary: unread,
      metric: '–',
      updatedAtIso: null,
      externalUrl: null,
    },
    'gemini-browser': {
      id: 'gemini-browser',
      labelKo: 'Gemini 가상 브라우저',
      status: 'idle',
      connection: 'unknown',
      connectionCheckedAtIso: null,
      summary: unread,
      metric: '–',
      updatedAtIso: null,
      externalUrl: null,
    },
    cloudflare: {
      id: 'cloudflare',
      labelKo: 'Cloudflare Edge',
      status: 'idle',
      connection: 'unknown',
      connectionCheckedAtIso: null,
      summary: unread,
      metric: '–',
      updatedAtIso: null,
      externalUrl: siteUrl,
    },
    gcp: {
      id: 'gcp',
      labelKo: 'GCP 서버',
      status: 'idle',
      connection: 'unknown',
      connectionCheckedAtIso: null,
      summary: unread,
      metric: '–',
      updatedAtIso: null,
      externalUrl: null,
    },
  };
}

export {
  formatLiveWeatherBadge,
  mapOpenMeteoToSliceWeather,
  resolveSliceWeather,
  weatherHasLevels,
} from './sliceWeatherMapping.ts';

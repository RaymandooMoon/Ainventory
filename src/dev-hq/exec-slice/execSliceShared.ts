/** Module-level types and constants shared by the ExecSuiteSlicePage split. */
import '../devHq.css';
import './execSuiteSlice.css';
import type { SliceWeatherKind } from './execAutonomousLife.ts';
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
  readonly tier?: string;
}

export interface AgentBrainProfileState {
  readonly agentId: string;
  readonly modelId: string;
  readonly autonomyEnabled: boolean;
  readonly personaPrompt?: string;
}

export const DEFAULT_BRAIN_MODELS: readonly AgentBrainModelOption[] = [
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen (균형 · 자율 의지)', tier: 'free-compatible' },
  { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash Lite (초고속 · 저비용)', tier: 'free-compatible' },
  { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash (안정형)', tier: 'free-compatible' },
];

export const DEFAULT_BRAIN_PROFILES: Record<string, AgentBrainProfileState> = {
  'exec-ceo': { agentId: 'exec-ceo', modelId: 'gemini-4-hydrogen', autonomyEnabled: true },
  'exec-aro': { agentId: 'exec-aro', modelId: 'gemini-3.1-flash-lite', autonomyEnabled: true },
  'exec-cto': { agentId: 'exec-cto', modelId: 'gemini-4-hydrogen', autonomyEnabled: true },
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
  { key: 'thunderstorm', label: '뇌우' },
];

export const TIME_PRESETS: readonly { hour: number; label: string }[] = [
  { hour: 9.5, label: '아침 09시' },
  { hour: 13.5, label: '낮 13시' },
  { hour: 17.8, label: '노을 18시' },
  { hour: 21.5, label: '야간 22시' },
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
  siteUrl = 'https://ainvtry.com/'
): Record<string, LiveIntegrationStatus> {
  const host = siteUrl.replace(/^https?:\/\//i, '').replace(/\/.*$/, '') || 'ainvtry.com';
  return {
    github: {
      id: 'github',
      labelKo: 'GitHub PR/CI',
      status: 'idle',
      summary: `${repo} 대기 중`,
      metric: 'PR — · CI —',
      updatedAtIso: null,
      externalUrl: `https://github.com/${repo}`,
    },
    antigravity: {
      id: 'antigravity',
      labelKo: 'Antigravity 세션',
      status: 'idle',
      summary: 'MCP 양방향 브리지 연결 대기',
      metric: '명령 큐 0건',
      updatedAtIso: null,
      externalUrl: null,
    },
    stitch: {
      id: 'stitch',
      labelKo: 'Google Stitch',
      status: 'idle',
      summary: 'UI 시안 · DESIGN.md 연동 대기',
      metric: '스크린 —',
      updatedAtIso: null,
      externalUrl: null,
    },
    'gemini-browser': {
      id: 'gemini-browser',
      labelKo: 'Gemini 가상 브라우저',
      status: 'idle',
      summary: 'Playwright · 라이브 QA 대기',
      metric: 'QC —',
      updatedAtIso: null,
      externalUrl: null,
    },
    cloudflare: {
      id: 'cloudflare',
      labelKo: 'Cloudflare Edge',
      status: 'idle',
      summary: `${host} Edge · Pages 대기`,
      metric: 'TTFB —',
      updatedAtIso: null,
      externalUrl: siteUrl,
    },
    gcp: {
      id: 'gcp',
      labelKo: 'GCP 서버',
      status: 'idle',
      summary: 'Cloud Run 런타임 측정 대기',
      metric: '메모리 측정 대기',
      updatedAtIso: null,
      externalUrl: null,
    },
  };
}

export function mapOpenMeteoToSliceWeather(code: number, dustGrade?: string): SliceWeatherKind {
  if (dustGrade === 'bad' || dustGrade === 'very_bad') return 'yellow_dust';
  if (code >= 95) return 'thunderstorm';
  if (code >= 71 && code <= 86) return 'snow';
  if (code >= 51 && code <= 67) return 'rain';
  if (code >= 45 && code <= 48) return 'fog';
  return 'clear';
}

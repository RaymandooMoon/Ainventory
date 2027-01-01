import type { QueuedCommandItem } from './OfficeIntegrationsDrawer.tsx';

const AGENT_NICKNAMES: Readonly<Record<string, string>> = {
  'exec-ceo': 'Anchor · CEO',
  'exec-aro': 'Mirror · ARO',
  'exec-cto': 'Forge · CTO',
  'dept-cto-stitch': 'Prism · DESIGN',
};

const BRIEF_FALLBACK_KO: Readonly<Record<string, string>> = {
  GEMINI_NOT_CONFIGURED: '서버 Gemini 키 없음',
  GEMINI_TIMEOUT: 'Gemini 6초 초과',
  GEMINI_ERROR: 'Gemini 호출 오류',
  GEMINI_EMPTY_RESPONSE: 'Gemini 빈 응답',
  RATE_LIMITED: '분당 브리핑 한도',
};

const BRIEF_FALLBACK_EN: Readonly<Record<string, string>> = {
  GEMINI_NOT_CONFIGURED: 'No server Gemini key',
  GEMINI_TIMEOUT: 'Gemini timed out (6s)',
  GEMINI_ERROR: 'Gemini request failed',
  GEMINI_EMPTY_RESPONSE: 'Gemini returned no text',
  RATE_LIMITED: 'Briefing rate limit',
};

export interface CommandStatusView {
  readonly label: string;
  readonly color: string;
}

export function describeCommandAgent(agentId: string): string {
  return AGENT_NICKNAMES[agentId] ?? agentId.replace('exec-', '').toUpperCase();
}

export function describeCommandStatus(cmd: QueuedCommandItem, locale: 'ko' | 'en' = 'ko'): CommandStatusView {
  const en = locale === 'en';
  if (cmd.status === 'completed') return { label: en ? 'Done' : '완료', color: '#4ADE80' };
  if (cmd.status === 'failed') return { label: en ? 'Failed' : '실행 실패', color: '#F87171' };
  if (cmd.status === 'running') return { label: en ? 'Running' : '실행 중', color: '#38BDF8' };
  if (cmd.dispatchMode === 'oauth-worker') {
    return cmd.workerOnlineAtDispatch
      ? { label: en ? 'Waiting for OAuth worker' : 'OAuth 워커 수령 대기', color: '#FBBF24' }
      : { label: en ? 'Worker offline · waiting' : '워커 오프라인 · 대기', color: '#F59E0B' };
  }
  if (cmd.dispatchMode === 'mcp-pull') {
    return { label: en ? 'Waiting for MCP pull · not run' : 'MCP 수령 대기 · 실행 안 됨', color: '#F59E0B' };
  }
  return { label: en ? 'Waiting' : '대기', color: '#FBBF24' };
}

export function describeCommandRoute(cmd: QueuedCommandItem, locale: 'ko' | 'en' = 'ko'): string | null {
  if (!cmd.dispatchMode) return null;
  const en = locale === 'en';
  const engine = cmd.assignedEngine ?? (en ? 'No engine assigned' : '엔진 미배정');
  if (cmd.dispatchMode === 'oauth-worker') {
    const host = cmd.workerHostLabel ?? (en ? 'worker' : '워커');
    const online = cmd.workerOnlineAtDispatch
      ? (en ? 'online' : '온라인')
      : (en ? 'offline' : '오프라인');
    return en
      ? `Owner ${describeCommandAgent(cmd.agentId)} · ${engine} · ${host} ${online} · job ${cmd.workerJobId ?? '—'}`
      : `담당 ${describeCommandAgent(cmd.agentId)} · ${engine} · ${host} ${online} · 잡 ${cmd.workerJobId ?? '—'}`;
  }
  return en
    ? `Owner ${describeCommandAgent(cmd.agentId)} · ${engine} · MCP Pull`
    : `담당 ${describeCommandAgent(cmd.agentId)} · ${engine} · MCP Pull 경로`;
}

export function describeBriefSource(cmd: QueuedCommandItem, locale: 'ko' | 'en' = 'ko'): string {
  const en = locale === 'en';
  if (cmd.briefMode === 'gemini-live') return en ? 'Written by Gemini 2.5' : 'Gemini 2.5 작성';
  if (cmd.briefMode === 'ain-talk-live') return en ? 'AIN Talk reply' : 'AIN Talk 응답';
  const fallbackTable = en ? BRIEF_FALLBACK_EN : BRIEF_FALLBACK_KO;
  const reason = cmd.briefFallbackReason ? fallbackTable[cmd.briefFallbackReason] : null;
  if (en) return reason ? `Auto text · ${reason}` : 'Auto text · no AI';
  return reason ? `자동 문구 · ${reason}` : '자동 문구 · AI 미사용';
}

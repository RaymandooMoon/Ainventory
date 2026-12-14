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

export interface CommandStatusView {
  readonly label: string;
  readonly color: string;
}

export function describeCommandAgent(agentId: string): string {
  return AGENT_NICKNAMES[agentId] ?? agentId.replace('exec-', '').toUpperCase();
}

export function describeCommandStatus(cmd: QueuedCommandItem): CommandStatusView {
  if (cmd.status === 'completed') return { label: '완료', color: '#4ADE80' };
  if (cmd.status === 'failed') return { label: '실행 실패', color: '#F87171' };
  if (cmd.status === 'running') return { label: '실행 중', color: '#38BDF8' };
  if (cmd.dispatchMode === 'oauth-worker') {
    return cmd.workerOnlineAtDispatch
      ? { label: 'OAuth 워커 수령 대기', color: '#FBBF24' }
      : { label: '워커 오프라인 · 대기', color: '#F59E0B' };
  }
  if (cmd.dispatchMode === 'mcp-pull') return { label: 'MCP 수령 대기 · 실행 안 됨', color: '#F59E0B' };
  return { label: '대기', color: '#FBBF24' };
}

export function describeCommandRoute(cmd: QueuedCommandItem): string | null {
  if (!cmd.dispatchMode) return null;
  const engine = cmd.assignedEngine ?? '엔진 미배정';
  if (cmd.dispatchMode === 'oauth-worker') {
    const host = cmd.workerHostLabel ?? '워커';
    const online = cmd.workerOnlineAtDispatch ? '온라인' : '오프라인';
    return `담당 ${describeCommandAgent(cmd.agentId)} · ${engine} · ${host} ${online} · 잡 ${cmd.workerJobId ?? '—'}`;
  }
  return `담당 ${describeCommandAgent(cmd.agentId)} · ${engine} · MCP Pull 경로`;
}

export function describeBriefSource(cmd: QueuedCommandItem): string {
  if (cmd.briefMode === 'gemini-live') return 'Gemini 2.5 작성';
  if (cmd.briefMode === 'ain-talk-live') return 'AIN Talk 응답';
  const reason = cmd.briefFallbackReason ? BRIEF_FALLBACK_KO[cmd.briefFallbackReason] : null;
  return reason ? `자동 문구 · ${reason}` : '자동 문구 · AI 미사용';
}

import type { ExecId } from './execSuiteSceneData.ts';

export type SlashCommandKind = 'goal' | 'meeting' | 'deploy' | 'status' | 'directive';

export interface DecomposedRelayStep {
  readonly agentId: ExecId;
  readonly roleLabel: string;
  readonly task: string;
}

export interface ParsedSlashCommand {
  readonly kind: SlashCommandKind;
  readonly rawText: string;
  readonly subject: string;
  readonly targetAgentId: ExecId;
  readonly relayHeadline: string;
  readonly steps: readonly DecomposedRelayStep[];
  readonly triggersBoardroom: boolean;
}

export const SLASH_COMMAND_SUGGESTIONS: readonly {
  readonly command: string;
  readonly label: string;
  readonly template: string;
}[] = [
  { command: '/goal', label: '/goal 목표 분해', template: '/goal ' },
  { command: '/meeting', label: '/meeting 회의 소집', template: '/meeting ' },
  { command: '/deploy', label: '/deploy 배포 점검', template: '/deploy ' },
  { command: '/status', label: '/status 현황 브리핑', template: '/status' },
];

export function prefixSlashCommand(draft: string, command: string): string {
  return command + ' ' + draft.replace(/^\s*\/(goal|meeting|deploy)(?:\s+|$)/i, '');
}

export function parseExecSlashCommand(
  rawInput: string,
  fallbackAgentId: ExecId = 'exec-ceo',
  locale: 'ko' | 'en' = 'ko'
): ParsedSlashCommand {
  const rawText = rawInput.trim();
  const match = /^\/(goal|meeting|deploy|status)\b\s*(.*)$/i.exec(rawText);

  if (!match) {
    return {
      kind: 'directive',
      rawText,
      subject: rawText,
      targetAgentId: fallbackAgentId,
      relayHeadline: rawText,
      steps: [],
      triggersBoardroom: false,
    };
  }

  const cmd = match[1].toLowerCase() as 'goal' | 'meeting' | 'deploy' | 'status';
  const subject = match[2].trim();

  if (cmd === 'goal') {
    const en = locale === 'en';
    const goal = subject || (en ? 'Run core milestone' : '핵심 마일스톤 실행');
    return {
      kind: 'goal',
      rawText,
      subject: goal,
      targetAgentId: 'exec-ceo',
      relayHeadline: en ? `Goal started: ${goal}` : `목표 착수: ${goal}`,
      triggersBoardroom: true,
      steps: [
        { agentId: 'exec-ceo', roleLabel: 'CEO', task: en ? `Set priority and scope — ${goal}` : `우선순위·스코프 확정 — ${goal}` },
        { agentId: 'exec-cto', roleLabel: 'CTO', task: en ? `Start architecture and API — ${goal}` : `아키텍처·API 구현 착수 — ${goal}` },
        { agentId: 'exec-aro', roleLabel: 'ARO', task: en ? `Check QA, security, and release — ${goal}` : `QA·보안·릴리스 기준 점검 — ${goal}` },
      ],
    };
  }

  if (cmd === 'meeting') {
    const en = locale === 'en';
    const topic = subject || (en ? 'All-executive sync' : '전 임원 동기화 회의');
    return {
      kind: 'meeting',
      rawText,
      subject: topic,
      targetAgentId: 'exec-ceo',
      relayHeadline: en ? `Boardroom called: ${topic}` : `대회의실 소집: ${topic}`,
      triggersBoardroom: true,
      steps: [
        { agentId: 'exec-ceo', roleLabel: 'CEO', task: en ? `Lead agenda — ${topic}` : `안건 주재 — ${topic}` },
      ],
    };
  }

  if (cmd === 'deploy') {
    const en = locale === 'en';
    const target = subject || (en ? 'Production release' : '프로덕션 릴리스');
    return {
      kind: 'deploy',
      rawText,
      subject: target,
      targetAgentId: 'exec-cto',
      relayHeadline: en ? `Checking deploy pipeline: ${target}` : `배포 파이프라인 점검: ${target}`,
      triggersBoardroom: false,
      steps: [
        { agentId: 'exec-cto', roleLabel: 'CTO', task: en ? `Verify build and health checks — ${target}` : `빌드·헬스체크 검증 — ${target}` },
        { agentId: 'exec-aro', roleLabel: 'ARO', task: en ? `Final regression and security audit — ${target}` : `회귀·보안 최종 감사 — ${target}` },
      ],
    };
  }

  return {
    kind: 'status',
    rawText,
    subject: subject || (locale === 'en' ? 'Connector status' : '연동 상태'),
    targetAgentId: fallbackAgentId,
    relayHeadline: locale === 'en' ? 'Status check requested' : '상태 확인 요청',
    triggersBoardroom: false,
    steps: [],
  };
}

/**
 * Office Command Dispatch — routes inbox / command-bar directives to a real executor.
 *
 * Before this module, `/commands` directives only landed in the MCP pull queue
 * (`office_poll_commands`), which the subscription-OAuth worker never reads. They
 * stayed `pending` forever while the inbox claimed they were "delivered".
 *
 * `planCommandDispatch` decides, per command, whether it becomes an OAuth worker job
 * (`oauth-worker`) or stays for an MCP client to pull (`mcp-pull`), and records why.
 */

import { classifyAinTalkIntent } from './officeWorkerCoordinator.js';

/** Public AIN Talk room each agent reports into (private rooms are never used for commands). */
const COMMAND_ROOM_BY_AGENT = Object.freeze({
  'exec-ceo': 'all-hands',
  'exec-cto': 'product',
  'exec-aro': 'product',
  'dept-cto-stitch': 'design',
});

/** Command fields persisted in `office_platform_commands.payload_json`. */
export const COMMAND_PAYLOAD_KEYS = Object.freeze([
  'approvalId',
  'externalUrl',
  'aiBrief',
  'briefMode',
  'briefedAtIso',
  'briefFallbackReason',
  'dispatchMode',
  'dispatchReason',
  'dispatchReasonKo',
  'workerJobId',
  'workerJobKind',
  'assignedEngine',
  'workerOnlineAtDispatch',
  'workerHostLabel',
  'roomId',
  'isPrivate',
]);

export function buildCommandPayload(cmd) {
  const out = {};
  for (const key of COMMAND_PAYLOAD_KEYS) out[key] = cmd?.[key] ?? null;
  return out;
}

export function resolveCommandRoom(agentId) {
  return COMMAND_ROOM_BY_AGENT[String(agentId || '')] || 'product';
}

/**
 * Pure decision: where does this command go, and why.
 * @param {{ agentId?: string, note?: string, workerAllowed?: boolean, isOperator?: boolean, assignedEngine?: string | null, isOAuthEngine?: boolean, workerOnline?: boolean, workerHostLabel?: string | null }} [input]
 * @returns {{ mode: 'oauth-worker' | 'mcp-pull', reason: string, reasonKo: string, jobKind: string | null, promptText: string, roomId: string }}
 */
export function planCommandDispatch({
  agentId,
  note,
  workerAllowed = false,
  isOperator = false,
  assignedEngine = null,
  isOAuthEngine = false,
  workerOnline = false,
  workerHostLabel = null,
} = {}) {
  const roomId = resolveCommandRoom(agentId);
  const intent = classifyAinTalkIntent(String(note || ''));
  const promptText = intent.cleanPrompt || String(note || '');
  const pull = (reason, reasonKo) => ({ mode: 'mcp-pull', reason, reasonKo, jobKind: null, promptText, roomId });

  if (!workerAllowed) {
    return pull('TENANT_NOT_ALLOWED_FOR_WORKER', '이 워크스페이스는 OAuth 워커 실행 대상이 아닙니다. MCP(office_poll_commands)로 가져가야 실행됩니다.');
  }
  if (!isOperator) {
    return pull('NOT_CHAIRMAN_SESSION', '의장 인증 세션이 아니어서 OAuth 워커로 넘기지 않았습니다. MCP 수령을 기다립니다.');
  }
  if (!isOAuthEngine) {
    return pull(
      'ENGINE_NOT_SUBSCRIPTION_OAUTH',
      `배정 엔진(${assignedEngine || '없음'})이 구독 OAuth 모델이 아니어서 워커로 넘기지 않았습니다.`
    );
  }

  const host = workerHostLabel || '로컬/VM';
  return {
    mode: 'oauth-worker',
    reason: workerOnline ? 'WORKER_ONLINE' : 'WORKER_OFFLINE_QUEUED',
    reasonKo: workerOnline
      ? `OAuth 워커(${host})에 전달했습니다. ${assignedEngine} 세션이 곧 착수합니다.`
      : `OAuth 워커가 오프라인입니다. 워커가 연결되면 ${assignedEngine} 세션이 바로 착수합니다.`,
    jobKind: intent.kind,
    promptText,
    roomId,
  };
}

/** One-line Korean status the quick-brief fallback uses instead of claiming delivery. */
export function describeDispatchForBrief(cmd) {
  if (!cmd?.dispatchMode) return '실행 경로 확인 중입니다.';
  return String(cmd.dispatchReasonKo || '').slice(0, 160);
}

/**
 * Status/result text the command card shows when its worker job changes state.
 * @param {{ agentId?: string, assignedEngine?: string, workerId?: string | null, status?: string, result?: Record<string, unknown> | null }} job
 * @param {string} phase
 * @param {{ agentName?: string | null, hostLabel?: string | null }} [opts]
 */
export function buildCommandAckFromJob(job, phase, { agentName = null, hostLabel = null } = {}) {
  const who = agentName || job?.agentId || 'AI';
  const engine = job?.assignedEngine || 'OAuth';
  if (phase === 'claimed') {
    return { status: 'running', ackResult: `${who} · ${engine} 세션 착수 (${hostLabel || job?.workerId || 'worker'})` };
  }
  const result = job?.result && typeof job.result === 'object' ? job.result : {};
  if (phase === 'cancelled' || job?.status === 'cancelled') {
    const text = String(result.headlineKo || result.replyKo || '30분 안에 워커가 연결되지 않아 만료·취소됐어요.');
    return { status: 'failed', ackResult: text.slice(0, 220) };
  }
  const failed = phase === 'failed' || job?.status === 'failed';
  const text = String(result.headlineKo || result.replyKo || (failed ? '워커 실행 실패' : '워커 실행 완료'));
  return { status: failed ? 'failed' : 'completed', ackResult: text.slice(0, 220) };
}

import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Link2, Plug, Sparkles, Unlink } from 'lucide-react';
import {
  disconnectOpenRouter,
  fetchAiConnectionStatus,
  revokeMcpConnectedClient,
  startOpenRouterPkce,
  updateOpenRouterModel,
  type AlwaysOnAiStatus,
} from '../../services/alwaysOnAiService.ts';
import { tx } from '../../utils/i18n.ts';
import { emitStatusCapsule, openExternalOAuthUrl, triggerHaptic } from '../../utils/nativeBridge.ts';
import '../../styles/alwaysOnAi.css';

export interface AiConnectorSettingsPanelProps {
  lang?: 'ko' | 'en';
  onOpenClosetAi?: () => void;
}

function getNextUtcMonthResetDate(periodYm?: string, nowMs = Date.now()): Date {
  const match = typeof periodYm === 'string' ? /^(\d{4})-(\d{2})$/.exec(periodYm.trim()) : null;
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    if (Number.isInteger(year) && Number.isInteger(month) && month >= 1 && month <= 12) {
      return new Date(Date.UTC(year, month, 1, 0, 0, 0));
    }
  }
  const now = new Date(nowMs);
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 0, 0));
}

function formatNextUtcMonthResetLabel(
  periodYm: string | undefined,
  lang: 'ko' | 'en',
  timeZone?: string,
  nowMs = Date.now()
): string {
  const resetAt = getNextUtcMonthResetDate(periodYm, nowMs);
  const locale = lang === 'en' ? 'en-US' : 'ko-KR';
  try {
    return new Intl.DateTimeFormat(locale, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      ...(timeZone ? { timeZone } : {}),
    }).format(resetAt);
  } catch {
    return `${resetAt.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
  }
}

export default function AiConnectorSettingsPanel({
  lang = 'ko',
  onOpenClosetAi,
}: AiConnectorSettingsPanelProps) {
  const [status, setStatus] = useState<AlwaysOnAiStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [copiedEndpoint, setCopiedEndpoint] = useState(false);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    try {
      const next = await fetchAiConnectionStatus();
      setStatus(next);
    } catch {
      // Non-fatal
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const handleConnectOpenRouter = async () => {
    setBusyAction('connect_openrouter');
    try {
      triggerHaptic('selection');
      const callbackUrl =
        typeof window !== 'undefined' ? `${window.location.origin}${window.location.pathname}` : undefined;
      const res = await startOpenRouterPkce(callbackUrl);
      if (res?.authorizeUrl) {
        if (typeof openExternalOAuthUrl === 'function') {
          await openExternalOAuthUrl(res.authorizeUrl);
        } else if (typeof window !== 'undefined') {
          window.location.assign(res.authorizeUrl);
        }
      }
    } catch (err: unknown) {
      const msg = (err as { message?: string })?.message;
      emitStatusCapsule(msg || tx(lang, 'OpenRouter 연결을 시작하지 못했습니다', 'Could not start OpenRouter connection'));
    } finally {
      setBusyAction(null);
    }
  };

  const handleModelChange = async (modelId: string) => {
    setBusyAction('model');
    try {
      await updateOpenRouterModel(modelId);
      setStatus((prev) =>
        prev ? { ...prev, openRouter: { ...prev.openRouter, preferredModel: modelId } } : prev
      );
      emitStatusCapsule(tx(lang, '기본 AI 모델을 변경했습니다', 'Preferred AI model updated'));
    } catch {
      emitStatusCapsule(tx(lang, '모델 변경에 실패했습니다', 'Failed to update model'));
    } finally {
      setBusyAction(null);
    }
  };

  const handleDisconnectOpenRouter = async () => {
    setBusyAction('disconnect_openrouter');
    try {
      await disconnectOpenRouter();
      await loadStatus();
      emitStatusCapsule(tx(lang, 'OpenRouter 연결을 해제했습니다', 'Disconnected OpenRouter'));
    } catch {
      emitStatusCapsule(tx(lang, '연결 해제에 실패했습니다', 'Failed to disconnect'));
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopyEndpoint = async () => {
    const endpoint = status?.mcp.endpointUrl;
    if (!endpoint) return;
    try {
      await navigator.clipboard.writeText(endpoint);
      triggerHaptic('selection');
      setCopiedEndpoint(true);
      emitStatusCapsule(tx(lang, 'MCP 주소를 복사했습니다', 'MCP endpoint copied'));
      setTimeout(() => setCopiedEndpoint(false), 1800);
    } catch {
      emitStatusCapsule(tx(lang, '복사에 실패했습니다', 'Copy failed'));
    }
  };

  const handleRevokeClient = async (tokenId: string) => {
    setBusyAction(`revoke_${tokenId}`);
    try {
      await revokeMcpConnectedClient(tokenId);
      setStatus((prev) =>
        prev
          ? {
              ...prev,
              mcp: {
                ...prev.mcp,
                connectedClients: prev.mcp.connectedClients.filter((c) => c.tokenId !== tokenId),
              },
            }
          : prev
      );
      emitStatusCapsule(tx(lang, '외부 AI 앱 연결을 해제했습니다', 'External AI client revoked'));
    } catch {
      emitStatusCapsule(tx(lang, '연결 해제에 실패했습니다', 'Failed to revoke client'));
    } finally {
      setBusyAction(null);
    }
  };

  if (loading && !status) {
    return (
      <div className="hig-sheet-card" data-ai-connector-panel="true">
        <div className="hig-caption">{tx(lang, 'AI 커넥터 상태를 확인하는 중…', 'Loading AI connector status…')}</div>
      </div>
    );
  }

  if (!status) return null;

  const { openRouter, managedCredits, mcp } = status;
  const creditRatio =
    managedCredits.totalAllowance > 0
      ? Math.max(0, Math.min(100, Math.round((managedCredits.remaining / managedCredits.totalAllowance) * 100)))
      : 0;
  const nextResetLabel = formatNextUtcMonthResetLabel(managedCredits.periodYm, lang);

  return (
    <section
      className="ai-hub-stack"
      aria-label={tx(lang, 'AI 커넥터 및 MCP 설정', 'AI Connector & MCP Hub')}
      data-ai-connector-panel="true"
    >
      {/* Module 1: Track A — OpenRouter 1-Click OAuth PKCE */}
      <div className="ai-hub-module" data-ai-openrouter-card="true">
        <div className="ai-hub-row-between">
          <span className="ai-hub-title">
            <Link2 size={14} aria-hidden="true" />
            {tx(lang, 'OpenRouter 1클릭 연결', 'OpenRouter 1-Click Connect')}
          </span>
          <span className={`ai-hub-badge ${openRouter.connected ? 'is-connected' : ''}`}>
            {openRouter.connected ? tx(lang, '연결됨', 'Connected') : tx(lang, '미연결', 'Not connected')}
          </span>
        </div>

        <p className="ai-hub-desc">
          {tx(
            lang,
            'API 키를 복사하지 않고 본인 OpenRouter 계정으로 옷장 AI를 바로 연결합니다. 연결 중에는 월간 크레딧이 차감되지 않습니다.',
            'Connect your OpenRouter account in 1 click without pasting keys. Connected sessions use 0 managed credits.'
          )}
        </p>

        {openRouter.connected ? (
          <>
            <div className="ai-hub-code-row">
              <span className="ai-hub-mono">{openRouter.keyPrefix || 'sk-or-v1-••••'}</span>
              <button
                type="button"
                className="ai-hub-btn-ghost"
                disabled={busyAction === 'disconnect_openrouter'}
                data-ai-openrouter-disconnect="true"
                onClick={() => void handleDisconnectOpenRouter()}
              >
                <Unlink size={12} aria-hidden="true" />
                {tx(lang, '해제', 'Disconnect')}
              </button>
            </div>
            <label>
              <span className="sr-only">{tx(lang, '사용할 AI 모델 선택', 'Preferred AI model')}</span>
              <select
                className="ai-hub-select"
                value={openRouter.preferredModel}
                disabled={busyAction === 'model'}
                data-ai-openrouter-model-select="true"
                onChange={(e) => void handleModelChange(e.target.value)}
              >
                {openRouter.curatedModels.map((m) => (
                  <option key={m.id} value={m.id}>
                    {lang === 'en' ? m.labelEn : m.labelKo}
                  </option>
                ))}
              </select>
            </label>
          </>
        ) : (
          <button
            type="button"
            className="ai-hub-btn-primary"
            disabled={busyAction === 'connect_openrouter'}
            data-ai-openrouter-connect="true"
            onClick={() => void handleConnectOpenRouter()}
          >
            <Sparkles size={14} aria-hidden="true" />
            {tx(lang, 'OpenRouter 1클릭 연결', 'Connect OpenRouter in 1 Click')}
          </button>
        )}
      </div>

      {/* Module 2: Pro Included Managed AI Credits */}
      <div className="ai-hub-module" data-ai-credits-card="true">
        <div className="ai-hub-row-between">
          <span className="ai-hub-title">
            <Sparkles size={14} aria-hidden="true" />
            {managedCredits.isPro
              ? tx(lang, 'Pro 기본 포함 AI 크레딧', 'Pro Included AI Credits')
              : tx(lang, '무료 체험 AI 크레딧', 'Starter AI Credits')}
          </span>
          <span className="ai-hub-badge" data-ai-credits-counter="true">
            {managedCredits.remaining} / {managedCredits.totalAllowance}
          </span>
        </div>

        <div className="ai-hub-progress-track" aria-hidden="true">
          <div className="ai-hub-progress-fill" style={{ width: `${creditRatio}%` }} />
        </div>

        <div className="ai-hub-row-between">
          <span className="ai-hub-desc">
            {managedCredits.skillBonusCredits > 0
              ? tx(
                  lang,
                  `스킬 보너스 +${managedCredits.skillBonusCredits} 크레딧 포함 · ${nextResetLabel}에 초기화돼요 (${managedCredits.periodYm})`,
                  `Includes +${managedCredits.skillBonusCredits} skill bonus · Resets ${nextResetLabel} (${managedCredits.periodYm})`
                )
              : tx(
                  lang,
                  `${nextResetLabel}에 초기화돼요 (${managedCredits.periodYm})`,
                  `Resets ${nextResetLabel} (${managedCredits.periodYm})`
                )}
          </span>
          {onOpenClosetAi && (
            <button
              type="button"
              className="ai-hub-btn-ghost"
              onClick={() => {
                triggerHaptic('selection');
                onOpenClosetAi();
              }}
            >
              {tx(lang, '옷장 AI 열기', 'Open Chat')}
            </button>
          )}
        </div>
      </div>

      {/* Module 3: Track D — Remote MCP Server (ChatGPT · Claude OAuth 2.1) */}
      <div className="ai-hub-module" data-ai-mcp-card="true">
        <div className="ai-hub-row-between">
          <span className="ai-hub-title">
            <Plug size={14} aria-hidden="true" />
            {tx(lang, 'ChatGPT · Claude MCP 연결', 'ChatGPT · Claude MCP')}
          </span>
          <span className="ai-hub-badge">OAuth 2.1</span>
        </div>

        <p className="ai-hub-desc">
          {tx(
            lang,
            '아래 주소를 ChatGPT 또는 Claude 커넥터에 붙여 넣으면 외부 채팅에서도 내 옷장 검색과 중복 구매 판독을 바로 쓸 수 있습니다.',
            'Paste this endpoint into ChatGPT or Claude Connectors to search your closet and run duplicate checks anywhere.'
          )}
        </p>

        <div className="ai-hub-code-row">
          <span className="ai-hub-mono" data-ai-mcp-endpoint="true">
            {mcp.endpointUrl}
          </span>
          <button
            type="button"
            className="ai-hub-btn-ghost"
            data-ai-mcp-copy="true"
            onClick={() => void handleCopyEndpoint()}
          >
            {copiedEndpoint ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
            {copiedEndpoint ? tx(lang, '복사됨', 'Copied') : tx(lang, '복사', 'Copy')}
          </button>
        </div>

        {mcp.connectedClients.length > 0 && (
          <div className="ai-mcp-client-list" data-ai-mcp-client-list="true">
            {mcp.connectedClients.map((client) => (
              <div key={client.tokenId} className="ai-mcp-client-row">
                <div className="ai-mcp-client-meta">
                  <span className="ai-mcp-client-name">{client.clientName}</span>
                  <span className="ai-mcp-client-sub">
                    {client.lastUsedAt
                      ? tx(
                          lang,
                          `최근 사용 ${client.lastUsedAt.slice(0, 10)}`,
                          `Last used ${client.lastUsedAt.slice(0, 10)}`
                        )
                      : tx(lang, `연결일 ${client.createdAt.slice(0, 10)}`, `Connected ${client.createdAt.slice(0, 10)}`)}
                  </span>
                </div>
                <button
                  type="button"
                  className="ai-hub-btn-ghost"
                  disabled={busyAction === `revoke_${client.tokenId}`}
                  data-ai-mcp-revoke={client.tokenId}
                  onClick={() => void handleRevokeClient(client.tokenId)}
                >
                  {tx(lang, '해제', 'Revoke')}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

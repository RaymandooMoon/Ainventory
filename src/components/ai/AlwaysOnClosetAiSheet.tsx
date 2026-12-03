import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Send, SlidersHorizontal, Sparkles, X } from 'lucide-react';
import {
  fetchAiConnectionStatus,
  sendClosetAiChat,
  type AlwaysOnAiStatus,
  type ClosetChatHistoryTurn,
} from '../../services/alwaysOnAiService.ts';
import { tx } from '../../utils/i18n.ts';
import { triggerHaptic } from '../../utils/nativeBridge.ts';
import '../../styles/alwaysOnAi.css';

interface GarmentSummary {
  id: number | string;
  name?: string;
  brand?: string;
  category?: string;
  image_url?: string;
  wear_count?: number;
  rarity?: { tier?: string; labelKo?: string; labelEn?: string };
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  suggestedGarmentIds?: number[];
  metaLabel?: string;
}

export interface AlwaysOnClosetAiSheetProps {
  open: boolean;
  onClose: () => void;
  garments: GarmentSummary[];
  closetKey?: string;
  lang?: 'ko' | 'en';
  weather?: { tempC?: number; condition?: string } | null;
  onSelectGarment?: (garment: GarmentSummary) => void;
  onOpenConnectorSettings?: () => void;
}

const QUICK_PROMPTS_KO = [
  '오늘 출근 코디 추천해줘',
  '잠자는 옷 활용법 알려줘',
  '블랙 코트 중복 구매 체크',
  '지금 계절 핵심 아이템 정리',
];

const QUICK_PROMPTS_EN = [
  'Suggest a work outfit for today',
  'How should I style unworn items?',
  'Check duplicates before buying a black coat',
  'Summarize key items for this season',
];

export default function AlwaysOnClosetAiSheet({
  open,
  onClose,
  garments,
  closetKey,
  lang = 'ko',
  weather = null,
  onSelectGarment,
  onOpenConnectorSettings,
}: AlwaysOnClosetAiSheetProps) {
  const [status, setStatus] = useState<AlwaysOnAiStatus | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [exhaustedError, setExhaustedError] = useState<string | null>(null);
  const streamEndRef = useRef<HTMLDivElement | null>(null);

  const garmentMap = useMemo(() => {
    const map = new Map<number, GarmentSummary>();
    for (const g of garments || []) {
      const idNum = Number(g?.id);
      if (Number.isFinite(idNum) && idNum > 0) {
        map.set(idNum, g);
      }
    }
    return map;
  }, [garments]);

  const loadStatus = useCallback(async () => {
    try {
      const res = await fetchAiConnectionStatus();
      setStatus(res);
    } catch {
      // Non-fatal; status pill will show default label
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void loadStatus();
  }, [open, loadStatus]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    streamEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, sending]);

  if (!open) return null;

  const quickPrompts = lang === 'en' ? QUICK_PROMPTS_EN : QUICK_PROMPTS_KO;

  const statusPillText = (() => {
    if (!status) return tx(lang, '옷장 AI 준비됨', 'Closet AI Ready');
    if (status.openRouter.connected) {
      const shortModel = status.openRouter.preferredModel.split('/').pop() || 'auto';
      return `OpenRouter · ${shortModel}`;
    }
    const { remaining, totalAllowance, isPro } = status.managedCredits;
    return isPro
      ? tx(lang, `Pro ${remaining} / ${totalAllowance} 크레딧`, `Pro ${remaining} / ${totalAllowance} credits`)
      : tx(lang, `무료 ${remaining} / ${totalAllowance} 크레딧`, `Free ${remaining} / ${totalAllowance} credits`);
  })();

  const handleSend = async (promptOverride?: string) => {
    const text = (promptOverride ?? draft).trim();
    if (!text || sending) return;

    triggerHaptic('selection');
    setExhaustedError(null);
    if (!promptOverride) setDraft('');

    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: text,
    };
    const nextHistory: ClosetChatHistoryTurn[] = [...messages, userMsg]
      .slice(-8)
      .map((m) => ({ role: m.role, content: m.content }));

    setMessages((prev) => [...prev, userMsg]);
    setSending(true);

    try {
      const res = await sendClosetAiChat({
        message: text,
        history: nextHistory.slice(0, -1),
        closetKey,
        weather,
        lang,
      });

      const metaLabel =
        res.providerUsed === 'openrouter_pkce'
          ? `OpenRouter · ${res.modelUsed} · ${tx(lang, '크레딧 차감 없음', '0 credits')}`
          : tx(
              lang,
              `기본 AI · 잔여 ${res.creditsRemaining ?? 0}/${res.creditsTotal ?? 0}`,
              `Managed AI · ${res.creditsRemaining ?? 0}/${res.creditsTotal ?? 0} left`
            );

      setMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: 'assistant',
          content: res.reply,
          suggestedGarmentIds: res.suggestedGarmentIds || [],
          metaLabel,
        },
      ]);

      if (typeof res.creditsRemaining === 'number') {
        setStatus((prev) =>
          prev
            ? {
                ...prev,
                managedCredits: {
                  ...prev.managedCredits,
                  remaining: res.creditsRemaining ?? prev.managedCredits.remaining,
                  used:
                    (res.creditsTotal ?? prev.managedCredits.totalAllowance) -
                    (res.creditsRemaining ?? prev.managedCredits.remaining),
                },
              }
            : prev
        );
      }
    } catch (err: unknown) {
      const errorObj = err as { code?: string; status?: number; message?: string };
      if (errorObj?.code === 'AI_CREDITS_EXHAUSTED' || errorObj?.status === 402) {
        setExhaustedError(
          tx(
            lang,
            '이번 달 기본 AI 크레딧을 모두 사용했습니다. OpenRouter 계정을 1클릭 연결하면 크레딧 차감 없이 계속 이용할 수 있습니다.',
            'Monthly Managed AI credits are depleted. Connect OpenRouter in 1 click to keep chatting with 0 credit deduction.'
          )
        );
      } else {
        setMessages((prev) => [
          ...prev,
          {
            id: `e_${Date.now()}`,
            role: 'assistant',
            content:
              errorObj?.message ||
              tx(
                lang,
                '지금은 응답을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.',
                'Could not reach Closet AI right now. Please try again shortly.'
              ),
          },
        ]);
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      className="ai-sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={tx(lang, '옷장 AI 스타일리스트', 'Always-On Closet AI')}
      data-closet-ai-sheet="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="ai-chat-sheet">
        <header className="ai-chat-header">
          <div className="ai-chat-header-left">
            <div className="ai-chat-title-row">
              <Sparkles size={16} aria-hidden="true" />
              <h2 className="ai-chat-title">{tx(lang, '옷장 AI', 'Closet AI')}</h2>
            </div>
            <div className="ai-status-pill" data-closet-ai-status-pill="true">
              {status?.openRouter.connected && <span className="ai-closet-trigger-dot" aria-hidden="true" />}
              <span>{statusPillText}</span>
            </div>
          </div>

          <div className="ai-chat-header-actions">
            {onOpenConnectorSettings && (
              <button
                type="button"
                className="ai-icon-btn"
                aria-label={tx(lang, 'AI 커넥터 및 MCP 설정', 'AI Connector and MCP Settings')}
                data-closet-ai-open-settings="true"
                onClick={() => {
                  triggerHaptic('selection');
                  onClose();
                  onOpenConnectorSettings();
                }}
              >
                <SlidersHorizontal size={15} aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              className="ai-icon-btn"
              aria-label={tx(lang, '닫기', 'Close')}
              onClick={onClose}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        </header>

        <div className="ai-quick-chips" role="list">
          {quickPrompts.map((chip) => (
            <button
              key={chip}
              type="button"
              className="ai-quick-chip"
              disabled={sending}
              onClick={() => void handleSend(chip)}
            >
              {chip}
            </button>
          ))}
        </div>

        <div className="ai-chat-stream" data-closet-ai-stream="true">
          {messages.length === 0 ? (
            <div className="ai-empty-state">
              <p className="ai-empty-title">
                {tx(lang, '내 옷장을 기준으로 바로 답합니다', 'Grounded strictly in your owned wardrobe')}
              </p>
              <p className="ai-empty-desc">
                {tx(
                  lang,
                  `현재 보유 의류 ${garments.length}벌의 소재·등급·착용 횟수를 반영해 출근 코디, 잠자는 옷 조합, 중복 구매 여부를 정리합니다.`,
                  `Uses fabric, rarity tier, and wear counts across your ${garments.length} owned items to build outfits and prevent duplicates.`
                )}
              </p>
            </div>
          ) : (
            messages.map((msg) => {
              const citedItems = (msg.suggestedGarmentIds || [])
                .map((id) => garmentMap.get(id))
                .filter((g): g is GarmentSummary => Boolean(g));
              return (
                <div key={msg.id} className={`ai-turn ${msg.role === 'user' ? 'is-user' : 'is-assistant'}`}>
                  <div className="ai-bubble">{msg.content}</div>
                  {citedItems.length > 0 && (
                    <div className="ai-cited-grid">
                      {citedItems.map((item) => {
                        const tier = String(item.rarity?.tier || 'normal').toLowerCase();
                        return (
                          <button
                            key={String(item.id)}
                            type="button"
                            className="ai-cited-card"
                            data-rarity-tier={tier}
                            onClick={() => {
                              triggerHaptic('selection');
                              onSelectGarment?.(item);
                              onClose();
                            }}
                          >
                            {item.image_url ? (
                              <img
                                src={item.image_url}
                                alt={item.name || ''}
                                className="ai-cited-thumb"
                                loading="lazy"
                              />
                            ) : (
                              <div className="ai-cited-thumb" aria-hidden="true" />
                            )}
                            <div className="ai-cited-body">
                              <span className="ai-cited-name">{item.name || `#${item.id}`}</span>
                              <span className="ai-cited-sub">
                                {[item.brand, `${Number(item.wear_count || 0)}${tx(lang, '회 착용', ' wears')}`]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {msg.metaLabel && <span className="ai-turn-meta">{msg.metaLabel}</span>}
                </div>
              );
            })
          )}

          {sending && (
            <div className="ai-turn is-assistant">
              <div className="ai-bubble">{tx(lang, '옷장 데이터를 정리하고 있습니다…', 'Reviewing your wardrobe…')}</div>
            </div>
          )}
          <div ref={streamEndRef} />
        </div>

        {exhaustedError && (
          <div className="ai-exhausted-banner" role="alert">
            <p className="ai-exhausted-text">{exhaustedError}</p>
            {onOpenConnectorSettings && (
              <button
                type="button"
                className="ai-hub-btn-primary"
                onClick={() => {
                  onClose();
                  onOpenConnectorSettings();
                }}
              >
                {tx(lang, 'OpenRouter 1클릭 연결하기', 'Connect OpenRouter in 1 Click')}
              </button>
            )}
          </div>
        )}

        <form
          className="ai-composer"
          onSubmit={(e) => {
            e.preventDefault();
            void handleSend();
          }}
        >
          <input
            type="text"
            className="ai-composer-input"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={tx(lang, '오늘 코디나 중복 구매 여부를 물어보세요', 'Ask about outfits, unworn pieces, or duplicates')}
            aria-label={tx(lang, '옷장 AI 질문 입력', 'Ask Closet AI')}
            data-closet-ai-input="true"
            maxLength={500}
            disabled={sending}
          />
          <button
            type="submit"
            className="ai-send-btn"
            disabled={sending || !draft.trim()}
            aria-label={tx(lang, '질문 보내기', 'Send message')}
            data-closet-ai-send="true"
          >
            <Send size={16} aria-hidden="true" />
          </button>
        </form>
      </div>
    </div>
  );
}

import type { RefObject } from 'react';
import { History } from 'lucide-react';
import A2uiSurfaceRenderer from '../../a2ui/A2uiSurfaceRenderer.tsx';
import type { A2uiActionEvent } from '../../a2ui/AtelierCatalog.tsx';
import type { A2uiMessage } from '../../a2ui/index.ts';
import { formatClosetAiBubbleText } from '../../services/closetAiHistoryStore.ts';
import { tx } from '../../utils/i18n.ts';
import { triggerHaptic } from '../../utils/nativeBridge.ts';

export interface ClosetAiGarmentSummary {
  id: number | string;
  name?: string;
  brand?: string;
  category?: string;
  image_url?: string;
  wear_count?: number;
  is_wishlist?: boolean | number;
  rarity?: { tier?: string; labelKo?: string; labelEn?: string };
}

export interface ClosetAiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  suggestedGarmentIds?: number[];
  a2uiMessages?: A2uiMessage[];
  metaLabel?: string;
  createdAt?: string;
  isError?: boolean;
}

export interface ClosetAiMessageStreamProps {
  messages: ReadonlyArray<ClosetAiChatMessage>;
  garmentMap: ReadonlyMap<number, ClosetAiGarmentSummary>;
  garmentCount: number;
  sessionCount: number;
  quickPrompts: ReadonlyArray<string>;
  sessionLoading: boolean;
  sending: boolean;
  streamingStatus?: string | null;
  streamingA2uiMessages?: ReadonlyArray<A2uiMessage>;
  historyError: string | null;
  lang: 'ko' | 'en';
  streamEndRef: RefObject<HTMLDivElement | null>;
  onSendQuickPrompt: (prompt: string) => void;
  onOpenHistory: () => void;
  onSelectGarment?: (garment: ClosetAiGarmentSummary) => void;
  onA2uiAction?: (event: A2uiActionEvent) => Promise<void> | void;
  onCloseAfterSelect: () => void;
}

export default function ClosetAiMessageStream({
  messages,
  garmentMap,
  garmentCount,
  sessionCount,
  quickPrompts,
  sessionLoading,
  sending,
  streamingStatus = null,
  streamingA2uiMessages = [],
  historyError,
  lang,
  streamEndRef,
  onSendQuickPrompt,
  onOpenHistory,
  onSelectGarment,
  onA2uiAction,
  onCloseAfterSelect,
}: ClosetAiMessageStreamProps) {
  const lastAssistantIdx = (() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i]?.role === 'assistant' && !messages[i]?.isError) return i;
    }
    return -1;
  })();

  return (
    <div className="ai-chat-stream ai-dock-stream" data-closet-ai-stream="true">
      {historyError && (
        <div className="ai-history-notice" role="alert">
          {historyError}
        </div>
      )}

      {sessionLoading && messages.length === 0 ? (
        <div className="ai-empty-state is-compact">
          <p className="ai-empty-desc">
            {tx(lang, '이전 대화를 불러오고 있습니다…', 'Loading previous conversation…')}
          </p>
        </div>
      ) : messages.length === 0 ? (
        <div className="ai-empty-state is-compact">
          <p className="ai-empty-title">
            {tx(
              lang,
              `보유 의류 ${garmentCount}벌 기준으로 바로 답합니다`,
              `Grounded in your ${garmentCount} owned items`
            )}
          </p>
          <div className="ai-quick-chips is-inline" role="list">
            {quickPrompts.map((chip) => (
              <button
                key={chip}
                type="button"
                className="ai-quick-chip"
                disabled={sending || sessionLoading}
                onClick={() => onSendQuickPrompt(chip)}
              >
                {chip}
              </button>
            ))}
          </div>
          {sessionCount > 0 && (
            <button
              type="button"
              className="ai-hub-btn-ghost ai-empty-history-shortcut"
              onClick={() => {
                triggerHaptic('selection');
                onOpenHistory();
              }}
            >
              <History size={13} aria-hidden="true" />
              <span>
                {tx(lang, `이전 대화 ${sessionCount}건 보기`, `View ${sessionCount} past chats`)}
              </span>
            </button>
          )}
        </div>
      ) : (
        messages.map((msg, idx) => {
          const hasA2ui = Array.isArray(msg.a2uiMessages) && msg.a2uiMessages.length > 0;
          const citedItems = !hasA2ui
            ? (msg.suggestedGarmentIds || [])
                .map((id) => garmentMap.get(id))
                .filter((g): g is ClosetAiGarmentSummary => Boolean(g))
            : [];
          const displayContent =
            msg.role === 'assistant'
              ? formatClosetAiBubbleText(msg.content, garmentMap, lang)
              : msg.content;
          const hideChoicePicker = idx === lastAssistantIdx;

          return (
            <div key={msg.id} className={`ai-turn ${msg.role === 'user' ? 'is-user' : 'is-assistant'}`}>
              <div className="ai-bubble">{displayContent}</div>

              {hasA2ui && onA2uiAction && (
                <A2uiSurfaceRenderer
                  messages={msg.a2uiMessages || []}
                  garmentMap={garmentMap}
                  lang={lang}
                  busy={sending}
                  hideChoicePicker={hideChoicePicker}
                  onAction={onA2uiAction}
                />
              )}

              {!hasA2ui && citedItems.length > 0 && (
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
                          onCloseAfterSelect();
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
        <div className="ai-turn is-assistant" data-closet-ai-streaming="true">
          <div className="ai-bubble">
            <span className="a2ui-stream-status">
              <span className="a2ui-stream-dot" aria-hidden="true" />
              <span>
                {streamingStatus ||
                  tx(lang, '옷장 데이터를 정리하고 있습니다…', 'Reviewing your wardrobe…')}
              </span>
            </span>
          </div>
          {streamingA2uiMessages.length > 0 && onA2uiAction && (
            <A2uiSurfaceRenderer
              messages={streamingA2uiMessages}
              garmentMap={garmentMap}
              lang={lang}
              busy
              hideChoicePicker
              onAction={onA2uiAction}
            />
          )}
        </div>
      )}
      <div ref={streamEndRef} />
    </div>
  );
}

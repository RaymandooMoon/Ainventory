import { MessageSquare, SquarePen, Trash2 } from 'lucide-react';
import type { ClosetAiSessionSummary } from '../../services/alwaysOnAiService.ts';
import {
  formatClosetChatTimestamp,
  isDegenerateClosetAiReply,
} from '../../services/closetAiHistoryStore.ts';
import { tx } from '../../utils/i18n.ts';
import { triggerHaptic } from '../../utils/nativeBridge.ts';

export interface ClosetAiHistoryPanelProps {
  sessions: ReadonlyArray<ClosetAiSessionSummary>;
  activeSessionId: string | null;
  loading: boolean;
  deletingSessionId: string | null;
  error: string | null;
  lang: 'ko' | 'en';
  onStartNewChat: () => void;
  onSelectSession: (sessionId: string) => void;
  onDeleteSession: (sessionId: string) => void;
}

export default function ClosetAiHistoryPanel({
  sessions,
  activeSessionId,
  loading,
  deletingSessionId,
  error,
  lang,
  onStartNewChat,
  onSelectSession,
  onDeleteSession,
}: ClosetAiHistoryPanelProps) {
  return (
    <section
      className="ai-history-panel"
      aria-label={tx(lang, '대화 기록 목록', 'Saved chat history')}
      data-closet-ai-history-panel="true"
    >
      <div className="ai-history-toolbar">
        <div className="ai-history-toolbar-meta">
          <span className="ai-history-toolbar-title">{tx(lang, '대화 기록', 'Chat History')}</span>
          <span className="ai-history-toolbar-count">
            {tx(lang, `${sessions.length}건`, `${sessions.length}`)}
          </span>
        </div>
        <button type="button" className="ai-hub-btn-ghost" onClick={onStartNewChat}>
          <SquarePen size={13} aria-hidden="true" />
          <span>{tx(lang, '새 대화', 'New Chat')}</span>
        </button>
      </div>

      {error && (
        <div className="ai-history-notice" role="alert">
          {error}
        </div>
      )}

      {loading && sessions.length === 0 ? (
        <div className="ai-empty-state">
          <p className="ai-empty-desc">
            {tx(lang, '대화 기록을 불러오고 있습니다…', 'Loading your chat history…')}
          </p>
        </div>
      ) : sessions.length === 0 ? (
        <div className="ai-empty-state">
          <p className="ai-empty-title">
            {tx(lang, '아직 저장된 대화 기록이 없습니다', 'No saved chats yet')}
          </p>
          <p className="ai-empty-desc">
            {tx(
              lang,
              '코디나 쇼핑 질문을 보내면 대화가 여기에 자동으로 남습니다.',
              'Your outfit and shopping conversations will be saved here automatically.'
            )}
          </p>
          <button
            type="button"
            className="ai-hub-btn-primary ai-history-empty-cta"
            onClick={onStartNewChat}
          >
            {tx(lang, '새 대화 시작하기', 'Start a new chat')}
          </button>
        </div>
      ) : (
        <ul className="ai-history-list" role="list">
          {sessions.map((session) => {
            const isCurrent = session.id === activeSessionId;
            const formattedTime = formatClosetChatTimestamp(session.updatedAt, lang);
            return (
              <li
                key={session.id}
                className={`ai-history-item${isCurrent ? ' is-current' : ''}`}
                data-closet-ai-session-item={session.id}
              >
                <button
                  type="button"
                  className="ai-history-item-main"
                  onClick={() => {
                    triggerHaptic('selection');
                    onSelectSession(session.id);
                  }}
                >
                  <div className="ai-history-item-top">
                    <span className="ai-history-item-title">{session.title}</span>
                    {isCurrent && (
                      <span className="ai-history-current-tag">
                        {tx(lang, '현재 대화', 'Current')}
                      </span>
                    )}
                  </div>
                  {session.lastMessagePreview && (
                    <p className="ai-history-item-preview">
                      {isDegenerateClosetAiReply(session.lastMessagePreview)
                        ? tx(lang, '이전 응답을 다시 불러올 수 있습니다.', 'Tap to reopen this chat.')
                        : session.lastMessagePreview}
                    </p>
                  )}
                  <div className="ai-history-item-meta">
                    <span className="ai-history-item-turns">
                      <MessageSquare size={11} aria-hidden="true" />
                      {tx(lang, `메시지 ${session.messageCount}개`, `${session.messageCount} messages`)}
                    </span>
                    {formattedTime && <span>{formattedTime}</span>}
                  </div>
                </button>

                <button
                  type="button"
                  className="ai-history-delete-btn"
                  disabled={Boolean(deletingSessionId)}
                  aria-label={tx(lang, '대화 삭제', 'Delete chat')}
                  data-closet-ai-delete-session={session.id}
                  onClick={() => onDeleteSession(session.id)}
                >
                  <Trash2 size={14} aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

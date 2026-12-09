/**
 * src/components/ai/ClosetAiSheetChrome.tsx
 * ---------------------------------------------------------------------------
 * Cohesive header & minimized-bar chrome for AlwaysOnClosetAiSheet.
 * Implements Polished Variant A header hierarchy (context badge + 4 utility
 * icons + optional AI connector settings) while preserving all existing
 * `data-closet-ai-*` test contracts.
 */

import type { FormEvent, RefObject } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  History,
  Maximize2,
  Minimize2,
  Send,
  SlidersHorizontal,
  Sparkles,
  SquarePen,
  X,
} from 'lucide-react';
import { tx } from '../../utils/i18n.ts';
import { triggerHaptic } from '../../utils/nativeBridge.ts';

export interface ClosetAiMinibarProps {
  readonly draft: string;
  readonly sending: boolean;
  readonly sessionLoading: boolean;
  readonly sessionCount: number;
  readonly lang: 'ko' | 'en';
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly onDraftChange: (value: string) => void;
  readonly onSubmit: (e: FormEvent) => void;
  readonly onOpenHistory: () => void;
  readonly onExpandCompact: () => void;
}

export function ClosetAiMinibar({
  draft,
  sending,
  sessionLoading,
  sessionCount,
  lang,
  inputRef,
  onDraftChange,
  onSubmit,
  onOpenHistory,
  onExpandCompact,
}: ClosetAiMinibarProps) {
  return (
    <form className="ai-dock-minibar" onSubmit={onSubmit}>
      <button
        type="button"
        className="ai-icon-btn ai-minibar-icon-btn"
        aria-label={tx(lang, '대화 기록 보기', 'View chat history')}
        data-closet-ai-history-toggle="true"
        onClick={() => {
          triggerHaptic('selection');
          onOpenHistory();
        }}
      >
        <History size={15} aria-hidden="true" />
        {sessionCount > 0 && (
          <span className="ai-minibar-badge" data-closet-ai-history-count={sessionCount}>
            {sessionCount}
          </span>
        )}
      </button>

      <input
        ref={inputRef}
        type="text"
        className="ai-composer-input ai-minibar-input"
        value={draft}
        onChange={(e) => onDraftChange(e.target.value)}
        placeholder={tx(lang, '코디, 중복 구매, 세탁까지 물어보세요', 'Ask about outfits, duplicates, or care')}
        aria-label={tx(lang, '옷장 AI 질문 입력', 'Ask Closet AI')}
        data-closet-ai-input="true"
        maxLength={500}
        disabled={sending || sessionLoading}
      />

      <button
        type="button"
        className="ai-icon-btn"
        aria-label={tx(lang, '대화창 펼치기', 'Expand chat')}
        data-closet-ai-expand-bar="true"
        onClick={() => {
          triggerHaptic('selection');
          onExpandCompact();
        }}
      >
        <ChevronUp size={15} aria-hidden="true" />
      </button>

      <button
        type="submit"
        className="ai-send-btn"
        disabled={sending || sessionLoading || !draft.trim()}
        aria-label={tx(lang, '질문 보내기', 'Send message')}
        data-closet-ai-send="true"
      >
        <Send size={15} aria-hidden="true" />
      </button>
    </form>
  );
}

export interface ClosetAiHeaderProps {
  readonly lang: 'ko' | 'en';
  readonly viewMode: 'chat' | 'history';
  readonly isExpanded: boolean;
  readonly sending: boolean;
  readonly sessionCount: number;
  readonly statusPillText: string;
  readonly isConnectedDot: boolean;
  readonly showConnectorSettings: boolean;
  readonly onToggleHistory: () => void;
  readonly onStartNewChat: () => void;
  readonly onToggleExpand: () => void;
  readonly onMinimize: () => void;
  readonly onOpenConnectorSettings?: () => void;
  readonly onClose: () => void;
}

export function ClosetAiHeader({
  lang,
  viewMode,
  isExpanded,
  sending,
  sessionCount,
  statusPillText,
  isConnectedDot,
  showConnectorSettings,
  onToggleHistory,
  onStartNewChat,
  onToggleExpand,
  onMinimize,
  onOpenConnectorSettings,
  onClose,
}: ClosetAiHeaderProps) {
  return (
    <header className="ai-chat-header ai-dock-header">
      <div className="ai-chat-header-left ai-dock-header-left">
        <div className="ai-chat-title-row">
          <Sparkles size={14} aria-hidden="true" />
          <h2 className="ai-chat-title">
            {tx(lang, '옷장 AI 스타일리스트', 'Closet AI Stylist')}
          </h2>
        </div>
        <div className="ai-status-pill" data-closet-ai-status-pill="true">
          {isConnectedDot && <span className="ai-closet-trigger-dot" aria-hidden="true" />}
          <span>{statusPillText}</span>
        </div>
      </div>

      <div className="ai-chat-header-actions">
        <button
          type="button"
          className={`ai-header-pill-btn${viewMode === 'history' ? ' is-active' : ''}`}
          aria-pressed={viewMode === 'history'}
          aria-label={
            viewMode === 'history'
              ? tx(lang, '채팅으로 돌아가기', 'Back to chat')
              : tx(lang, '대화 기록 보기', 'View chat history')
          }
          data-closet-ai-history-toggle="true"
          onClick={onToggleHistory}
        >
          {viewMode === 'history' ? (
            <>
              <ArrowLeft size={13} aria-hidden="true" />
              <span>{tx(lang, '채팅', 'Chat')}</span>
            </>
          ) : (
            <>
              <History size={13} aria-hidden="true" />
              <span>{tx(lang, '기록', 'History')}</span>
              {sessionCount > 0 && (
                <span className="ai-history-count-badge" data-closet-ai-history-count={sessionCount}>
                  {sessionCount}
                </span>
              )}
            </>
          )}
        </button>

        <button
          type="button"
          className="ai-icon-btn"
          disabled={sending}
          aria-label={tx(lang, '새 대화 시작', 'Start new chat')}
          title={tx(lang, '새 대화', 'New Chat')}
          data-closet-ai-new-chat="true"
          onClick={onStartNewChat}
        >
          <SquarePen size={14} aria-hidden="true" />
        </button>

        <button
          type="button"
          className="ai-icon-btn"
          aria-label={
            isExpanded
              ? tx(lang, '기본 크기로 보기', 'Compact size')
              : tx(lang, '크게 보기', 'Expand view')
          }
          title={isExpanded ? tx(lang, '기본 크기', 'Compact') : tx(lang, '크게 보기', 'Expand')}
          data-closet-ai-expand="true"
          onClick={() => {
            triggerHaptic('selection');
            onToggleExpand();
          }}
        >
          {isExpanded ? (
            <Minimize2 size={14} aria-hidden="true" />
          ) : (
            <Maximize2 size={14} aria-hidden="true" />
          )}
        </button>

        <button
          type="button"
          className="ai-icon-btn"
          aria-label={tx(lang, '입력 바만 남기고 접기', 'Minimize to input bar')}
          title={tx(lang, '입력 바만 남기기', 'Minimize')}
          data-closet-ai-minimize="true"
          onClick={() => {
            triggerHaptic('selection');
            onMinimize();
          }}
        >
          <ChevronDown size={15} aria-hidden="true" />
        </button>

        {showConnectorSettings && onOpenConnectorSettings && (
          <button
            type="button"
            className="ai-icon-btn"
            aria-label={tx(lang, 'AI 커넥터 및 MCP 설정', 'AI Connector and MCP Settings')}
            data-closet-ai-open-settings="true"
            onClick={() => {
              triggerHaptic('selection');
              onOpenConnectorSettings();
            }}
          >
            <SlidersHorizontal size={14} aria-hidden="true" />
          </button>
        )}

        <button
          type="button"
          className="ai-icon-btn"
          aria-label={tx(lang, '닫기', 'Close')}
          onClick={onClose}
        >
          <X size={15} aria-hidden="true" />
        </button>
      </div>
    </header>
  );
}

export interface ClosetAiComposerDockProps {
  readonly lang: 'ko' | 'en';
  readonly draft: string;
  readonly sending: boolean;
  readonly sessionLoading: boolean;
  readonly exhaustedError: string | null;
  readonly refinements: ReadonlyArray<{ readonly id: string; readonly label: string; readonly prompt: string }>;
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly onDraftChange: (value: string) => void;
  readonly onSubmit: (e: FormEvent) => void;
  readonly onSendRefinement: (prompt: string) => void;
  readonly onOpenConnectorSettings?: () => void;
}

export function ClosetAiComposerDock({
  lang,
  draft,
  sending,
  sessionLoading,
  exhaustedError,
  refinements,
  inputRef,
  onDraftChange,
  onSubmit,
  onSendRefinement,
  onOpenConnectorSettings,
}: ClosetAiComposerDockProps) {
  return (
    <>
      {exhaustedError && (
        <div className="ai-exhausted-banner" role="alert">
          <p className="ai-exhausted-text">{exhaustedError}</p>
          {onOpenConnectorSettings && (
            <button
              type="button"
              className="ai-hub-btn-primary"
              onClick={onOpenConnectorSettings}
            >
              {tx(lang, 'OpenRouter 1클릭 연결하기', 'Connect OpenRouter in 1 Click')}
            </button>
          )}
        </div>
      )}

      {refinements.length > 0 && !sending && (
        <div
          className="ai-refinement-rail"
          role="list"
          aria-label={tx(lang, '빠른 코디 조정', 'Quick outfit refinements')}
          data-closet-ai-refinement-rail="true"
        >
          {refinements.map((chip) => (
            <button
              key={chip.id}
              type="button"
              className="a2ui-choice-chip"
              disabled={sending || sessionLoading}
              onClick={() => onSendRefinement(chip.prompt)}
            >
              {chip.label}
            </button>
          ))}
        </div>
      )}

      <form className="ai-composer ai-dock-composer" onSubmit={onSubmit}>
        <input
          ref={inputRef}
          type="text"
          className="ai-composer-input"
          value={draft}
          onChange={(e) => onDraftChange(e.target.value)}
          placeholder={tx(
            lang,
            '코디, 중복 구매, 세탁까지 물어보세요',
            'Ask about outfits, duplicates, or care'
          )}
          aria-label={tx(lang, '옷장 AI 질문 입력', 'Ask Closet AI')}
          data-closet-ai-input="true"
          maxLength={500}
          disabled={sending || sessionLoading}
        />
        <button
          type="submit"
          className="ai-send-btn"
          disabled={sending || sessionLoading || !draft.trim()}
          aria-label={tx(lang, '질문 보내기', 'Send message')}
          data-closet-ai-send="true"
        >
          <Send size={15} aria-hidden="true" />
        </button>
      </form>
    </>
  );
}

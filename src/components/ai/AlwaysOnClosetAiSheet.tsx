import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import {
  deleteClosetAiSession,
  fetchAiConnectionStatus,
  fetchClosetAiSession,
  fetchClosetAiSessions,
  sendClosetAiChat,
  type AlwaysOnAiStatus,
  type ClosetAiMessageRecord,
  type ClosetAiSessionSummary,
  type ClosetChatHistoryTurn,
} from '../../services/alwaysOnAiService.ts';
import {
  formatClosetChatTimestamp,
  loadCachedClosetAiHistory,
  mergeRemoteAndCachedSessions,
  removeCachedSession,
  saveCachedClosetAiHistory,
  upsertCachedSessionMessages,
  type CachedClosetAiHistoryState,
} from '../../services/closetAiHistoryStore.ts';
import { tx } from '../../utils/i18n.ts';
import { triggerHaptic } from '../../utils/nativeBridge.ts';
import ClosetAiHistoryPanel from './ClosetAiHistoryPanel.tsx';
import ClosetAiMessageStream, {
  type ClosetAiChatMessage as ChatMessage,
  type ClosetAiGarmentSummary as GarmentSummary,
} from './ClosetAiMessageStream.tsx';
import '../../styles/alwaysOnAi.css';

export interface AlwaysOnClosetAiSheetProps {
  open: boolean;
  onClose: () => void;
  userId?: number | string | null;
  garments: GarmentSummary[];
  closetKey?: string;
  lang?: 'ko' | 'en';
  weather?: { tempC?: number; condition?: string } | null;
  initialDockMode?: 'minimized' | 'compact' | 'expanded';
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

function buildStoredMessageMeta(record: ClosetAiMessageRecord, lang: 'ko' | 'en'): string | undefined {
  if (record.metaLabel) return record.metaLabel;
  if (record.role !== 'assistant') return undefined;
  const timePart = formatClosetChatTimestamp(record.createdAt, lang);
  if (record.providerUsed === 'openrouter_pkce') {
    const shortModel = (record.modelUsed || 'openrouter/auto').split('/').pop() || 'auto';
    return [`OpenRouter · ${shortModel}`, timePart].filter(Boolean).join(' · ');
  }
  const base = tx(lang, '기본 AI', 'Managed AI');
  return [base, timePart].filter(Boolean).join(' · ');
}

function toChatMessages(records: ReadonlyArray<ClosetAiMessageRecord>, lang: 'ko' | 'en'): ChatMessage[] {
  return records.map((rec) => ({
    id: rec.id,
    role: rec.role,
    content: rec.content,
    suggestedGarmentIds: rec.suggestedGarmentIds || [],
    metaLabel: buildStoredMessageMeta(rec, lang),
    createdAt: rec.createdAt,
  }));
}

export default function AlwaysOnClosetAiSheet({
  open,
  onClose,
  userId,
  garments,
  closetKey,
  lang = 'ko',
  weather = null,
  initialDockMode = 'compact',
  onSelectGarment,
  onOpenConnectorSettings,
}: AlwaysOnClosetAiSheetProps) {
  const [initialCache] = useState<CachedClosetAiHistoryState>(() => loadCachedClosetAiHistory(userId));
  const [status, setStatus] = useState<AlwaysOnAiStatus | null>(null);
  const [viewMode, setViewMode] = useState<'chat' | 'history'>('chat');
  const [dockMode, setDockMode] = useState<'minimized' | 'compact' | 'expanded'>(() => {
    const hasInitialMessages = Boolean(
      initialCache.activeSessionId && initialCache.messagesBySession[initialCache.activeSessionId]?.length
    );
    if (initialDockMode === 'minimized' && hasInitialMessages) {
      return 'compact';
    }
    return initialDockMode;
  });
  const [sessions, setSessions] = useState<ClosetAiSessionSummary[]>(() => initialCache.sessions);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(() => initialCache.activeSessionId);
  const [messages, setMessages] = useState<ChatMessage[]>(() =>
    initialCache.activeSessionId && initialCache.messagesBySession[initialCache.activeSessionId]?.length
      ? toChatMessages(initialCache.messagesBySession[initialCache.activeSessionId], lang)
      : []
  );
  const [historyLoading, setHistoryLoading] = useState(false);
  const [sessionLoading, setSessionLoading] = useState(false);
  const [deletingSessionId, setDeletingSessionId] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [exhaustedError, setExhaustedError] = useState<string | null>(null);

  const streamEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const requestEpochRef = useRef(0);
  const cacheRef = useRef<CachedClosetAiHistoryState>(initialCache);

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

  const handleClose = useCallback(() => {
    requestEpochRef.current += 1;
    setViewMode('chat');
    setDockMode('compact');
    onClose();
  }, [onClose]);

  const syncCacheState = useCallback(
    (next: CachedClosetAiHistoryState) => {
      cacheRef.current = next;
      saveCachedClosetAiHistory(userId, next);
    },
    [userId]
  );

  const openSavedSession = useCallback(
    async (sessionId: string) => {
      const epoch = ++requestEpochRef.current;
      setHistoryError(null);
      setActiveSessionId(sessionId);

      const cachedMsgs = cacheRef.current.messagesBySession[sessionId];
      setMessages(cachedMsgs && cachedMsgs.length > 0 ? toChatMessages(cachedMsgs, lang) : []);
      setViewMode('chat');

      if (sessionId.startsWith('local_')) {
        syncCacheState({ ...cacheRef.current, activeSessionId: sessionId });
        setSessionLoading(false);
        return;
      }

      setSessionLoading(true);
      try {
        const res = await fetchClosetAiSession(sessionId);
        if (requestEpochRef.current !== epoch) return;
        if (res?.ok && res.session) {
          const nextCache = upsertCachedSessionMessages(cacheRef.current, res.session, res.messages || []);
          syncCacheState(nextCache);
          setSessions(nextCache.sessions);
          setMessages(toChatMessages(res.messages || [], lang));
        }
      } catch {
        if (requestEpochRef.current !== epoch) return;
        if (!cachedMsgs || cachedMsgs.length === 0) {
          setHistoryError(
            tx(
              lang,
              '대화 내용을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.',
              'Could not load this conversation. Please try again shortly.'
            )
          );
        }
      } finally {
        if (requestEpochRef.current === epoch) {
          setSessionLoading(false);
        }
      }
    },
    [lang, syncCacheState]
  );

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const syncEpoch = ++requestEpochRef.current;

    const syncRemote = async () => {
      const cached = loadCachedClosetAiHistory(userId);
      cacheRef.current = cached;

      const statusPromise = fetchAiConnectionStatus()
        .then((res) => {
          if (!cancelled) setStatus(res);
        })
        .catch(() => {
          // Non-fatal; status pill shows fallback copy
        });

      const historyPromise = (async () => {
        try {
          if (!cancelled) setHistoryLoading(true);
          const res = await fetchClosetAiSessions({ limit: 40 });
          if (cancelled || requestEpochRef.current !== syncEpoch) return;
          if (res?.ok && Array.isArray(res.sessions)) {
            const merged = mergeRemoteAndCachedSessions(res.sessions, cacheRef.current);
            syncCacheState(merged);
            setSessions(merged.sessions);

            const targetSessionId = merged.activeSessionId ?? merged.sessions[0]?.id ?? null;
            if (!targetSessionId) {
              setActiveSessionId(null);
              setMessages([]);
              return;
            }
            setActiveSessionId(targetSessionId);
            const sessionRes = await fetchClosetAiSession(targetSessionId);
            if (cancelled || requestEpochRef.current !== syncEpoch) return;
            if (sessionRes?.ok && sessionRes.session) {
              const hydrated = upsertCachedSessionMessages(
                cacheRef.current,
                sessionRes.session,
                sessionRes.messages || []
              );
              syncCacheState(hydrated);
              setSessions(hydrated.sessions);
              setMessages(toChatMessages(sessionRes.messages || [], lang));
            }
          }
        } catch {
          // Keep cached sessions if offline or server temporarily unreachable
        } finally {
          if (!cancelled) {
            setHistoryLoading(false);
          }
        }
      })();

      await Promise.all([statusPromise, historyPromise]);
    };

    void syncRemote();
    return () => {
      cancelled = true;
    };
  }, [open, lang, syncCacheState, userId]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (viewMode === 'history') {
          setViewMode('chat');
        } else {
          handleClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, viewMode, handleClose]);

  useEffect(() => {
    if (viewMode === 'chat') {
      streamEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length, sending, viewMode]);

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

  const handleStartNewChat = () => {
    if (sending) return;
    triggerHaptic('selection');
    requestEpochRef.current += 1;
    setViewMode('chat');
    setDockMode((prev) => (prev === 'minimized' ? 'compact' : prev));
    setSessionLoading(false);
    setActiveSessionId(null);
    setMessages([]);
    setExhaustedError(null);
    setHistoryError(null);
    syncCacheState({ ...cacheRef.current, activeSessionId: null });
    setTimeout(() => inputRef.current?.focus(), 30);
  };

  const handleToggleHistory = () => {
    triggerHaptic('selection');
    setHistoryError(null);
    setDockMode((prev) => (prev === 'minimized' ? 'compact' : prev));
    setViewMode((prev) => (prev === 'history' ? 'chat' : 'history'));
  };

  const handleDeleteSession = async (sessionId: string) => {
    if (deletingSessionId) return;
    triggerHaptic('selection');
    setDeletingSessionId(sessionId);
    setHistoryError(null);
    try {
      if (!sessionId.startsWith('local_')) {
        await deleteClosetAiSession(sessionId);
      }
      const nextCache = removeCachedSession(cacheRef.current, sessionId);
      syncCacheState(nextCache);
      setSessions(nextCache.sessions);
      if (activeSessionId === sessionId) {
        requestEpochRef.current += 1;
        setActiveSessionId(null);
        setMessages([]);
      }
    } catch {
      setHistoryError(
        tx(
          lang,
          '대화를 삭제하지 못했습니다. 잠시 후 다시 시도해 주세요.',
          'Could not delete this chat. Please try again.'
        )
      );
    } finally {
      setDeletingSessionId(null);
    }
  };

  const handleSend = async (promptOverride?: string) => {
    const text = (promptOverride ?? draft).trim();
    if (!text || sending || sessionLoading) return;

    triggerHaptic('selection');
    const sendEpoch = ++requestEpochRef.current;
    setViewMode('chat');
    setDockMode((prev) => (prev === 'minimized' ? 'compact' : prev));
    setExhaustedError(null);
    setHistoryError(null);
    if (!promptOverride) setDraft('');

    const nowIso = new Date().toISOString();
    const tempUserId = `u_${Date.now()}`;
    const userMsg: ChatMessage = {
      id: tempUserId,
      role: 'user',
      content: text,
      createdAt: nowIso,
    };
    const cleanPriorMessages = messages.filter((m) => !m.isError);
    const nextHistory: ClosetChatHistoryTurn[] = [...cleanPriorMessages, userMsg]
      .slice(-8)
      .map((m) => ({ role: m.role, content: m.content }));

    const currentSessionForSend =
      activeSessionId && !activeSessionId.startsWith('local_') ? activeSessionId : null;
    setMessages((prev) => [...prev, userMsg]);
    setSending(true);

    try {
      const res = await sendClosetAiChat({
        message: text,
        sessionId: currentSessionForSend,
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

      const resolvedSessionId = res.sessionId || activeSessionId || `local_${Date.now()}`;
      const resolvedUpdatedAt = res.updatedAt || new Date().toISOString();
      const persistedUserMsg: ChatMessage = {
        ...userMsg,
        id: res.userMessageId || tempUserId,
      };
      const assistantMsg: ChatMessage = {
        id: res.assistantMessageId || `a_${Date.now()}`,
        role: 'assistant',
        content: res.reply,
        suggestedGarmentIds: res.suggestedGarmentIds || [],
        metaLabel,
        createdAt: resolvedUpdatedAt,
      };

      const nextThread = [...cleanPriorMessages, persistedUserMsg, assistantMsg];

      const existingSummary = cacheRef.current.sessions.find((s) => s.id === resolvedSessionId);
      const nextSummary: ClosetAiSessionSummary = {
        id: resolvedSessionId,
        closetKey: existingSummary?.closetKey || closetKey || '',
        title:
          res.sessionTitle ||
          existingSummary?.title ||
          (text.length > 42 ? `${text.slice(0, 41).trimEnd()}…` : text),
        lastMessagePreview: res.reply.replace(/\s+/g, ' ').trim().slice(0, 120),
        messageCount: nextThread.length,
        createdAt: existingSummary?.createdAt || nowIso,
        updatedAt: resolvedUpdatedAt,
      };
      const recordList: ClosetAiMessageRecord[] = nextThread.map((m) => ({
        id: m.id,
        sessionId: resolvedSessionId,
        role: m.role,
        content: m.content,
        suggestedGarmentIds: m.suggestedGarmentIds || [],
        metaLabel: m.metaLabel,
        createdAt: m.createdAt || resolvedUpdatedAt,
      }));
      const nextCache = upsertCachedSessionMessages(cacheRef.current, nextSummary, recordList);
      syncCacheState(nextCache);
      setSessions(nextCache.sessions);

      if (requestEpochRef.current === sendEpoch) {
        setActiveSessionId(resolvedSessionId);
        setMessages(nextThread);
      }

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
      if (requestEpochRef.current !== sendEpoch) return;
      const errorObj = err as { code?: string; status?: number; message?: string };
      if (errorObj?.code === 'AI_CREDITS_EXHAUSTED' || errorObj?.status === 402) {
        setMessages(cleanPriorMessages);
        if (!promptOverride) setDraft(text);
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
            isError: true,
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

  const isMinimized = dockMode === 'minimized';
  const isExpanded = dockMode === 'expanded';

  return (
    <section
      className={`ai-dock-layer is-${dockMode}`}
      role="region"
      aria-label={tx(lang, '옷장 AI 대화창', 'Always-On Closet AI Chat')}
      data-closet-ai-sheet="true"
      data-closet-ai-dock-mode={dockMode}
    >
      <div className={`ai-dock-card is-${dockMode}`}>
        {isMinimized ? (
          <form
            className="ai-dock-minibar"
            onSubmit={(e) => {
              e.preventDefault();
              void handleSend();
            }}
          >
            <button
              type="button"
              className="ai-icon-btn ai-minibar-icon-btn"
              aria-label={tx(lang, '대화 기록 보기', 'View chat history')}
              data-closet-ai-history-toggle="true"
              onClick={() => {
                triggerHaptic('selection');
                setDockMode('compact');
                setViewMode('history');
              }}
            >
              <History size={15} aria-hidden="true" />
              {sessions.length > 0 && (
                <span className="ai-minibar-badge" data-closet-ai-history-count={sessions.length}>
                  {sessions.length}
                </span>
              )}
            </button>

            <input
              ref={inputRef}
              type="text"
              className="ai-composer-input ai-minibar-input"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={tx(lang, '옷장 AI에게 물어보세요', 'Ask Closet AI anything')}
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
                setDockMode('compact');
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
        ) : (
          <>
            <header className="ai-chat-header ai-dock-header">
              <div className="ai-chat-header-left ai-dock-header-left">
                <div className="ai-chat-title-row">
                  <Sparkles size={14} aria-hidden="true" />
                  <h2 className="ai-chat-title">{tx(lang, '옷장 AI', 'Closet AI')}</h2>
                </div>
                <div className="ai-status-pill" data-closet-ai-status-pill="true">
                  {status?.openRouter.connected && <span className="ai-closet-trigger-dot" aria-hidden="true" />}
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
                  onClick={handleToggleHistory}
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
                      {sessions.length > 0 && (
                        <span className="ai-history-count-badge" data-closet-ai-history-count={sessions.length}>
                          {sessions.length}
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
                  onClick={handleStartNewChat}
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
                    setDockMode((prev) => (prev === 'expanded' ? 'compact' : 'expanded'));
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
                    setViewMode('chat');
                    setDockMode('minimized');
                  }}
                >
                  <ChevronDown size={15} aria-hidden="true" />
                </button>

                {onOpenConnectorSettings && (
                  <button
                    type="button"
                    className="ai-icon-btn"
                    aria-label={tx(lang, 'AI 커넥터 및 MCP 설정', 'AI Connector and MCP Settings')}
                    data-closet-ai-open-settings="true"
                    onClick={() => {
                      triggerHaptic('selection');
                      handleClose();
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
                  onClick={handleClose}
                >
                  <X size={15} aria-hidden="true" />
                </button>
              </div>
            </header>

            {viewMode === 'history' ? (
              <ClosetAiHistoryPanel
                sessions={sessions}
                activeSessionId={activeSessionId}
                loading={historyLoading}
                deletingSessionId={deletingSessionId}
                error={historyError}
                lang={lang}
                onStartNewChat={handleStartNewChat}
                onSelectSession={(sid) => void openSavedSession(sid)}
                onDeleteSession={(sid) => void handleDeleteSession(sid)}
              />
            ) : (
              <>
                <ClosetAiMessageStream
                  messages={messages}
                  garmentMap={garmentMap}
                  garmentCount={garments.length}
                  sessionCount={sessions.length}
                  quickPrompts={quickPrompts}
                  sessionLoading={sessionLoading}
                  sending={sending}
                  historyError={historyError}
                  lang={lang}
                  streamEndRef={streamEndRef}
                  onSendQuickPrompt={(chip) => void handleSend(chip)}
                  onOpenHistory={() => setViewMode('history')}
                  onSelectGarment={onSelectGarment}
                  onCloseAfterSelect={handleClose}
                />

                {exhaustedError && (
                  <div className="ai-exhausted-banner" role="alert">
                    <p className="ai-exhausted-text">{exhaustedError}</p>
                    {onOpenConnectorSettings && (
                      <button
                        type="button"
                        className="ai-hub-btn-primary"
                        onClick={() => {
                          handleClose();
                          onOpenConnectorSettings();
                        }}
                      >
                        {tx(lang, 'OpenRouter 1클릭 연결하기', 'Connect OpenRouter in 1 Click')}
                      </button>
                    )}
                  </div>
                )}

                <form
                  className="ai-composer ai-dock-composer"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleSend();
                  }}
                >
                  <input
                    ref={inputRef}
                    type="text"
                    className="ai-composer-input"
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    placeholder={tx(lang, '오늘 코디나 중복 구매 여부를 물어보세요', 'Ask about outfits, unworn pieces, or duplicates')}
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
            )}
          </>
        )}
      </div>
    </section>
  );
}

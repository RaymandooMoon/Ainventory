import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { extractRefinementChoicesFromMessages } from '../../a2ui/A2uiSurfaceRenderer.tsx';
import type { A2uiActionEvent } from '../../a2ui/AtelierCatalog.tsx';
import type { A2uiMessage } from '../../a2ui/index.ts';
import {
  deleteClosetAiSession,
  fetchAiConnectionStatus,
  fetchClosetAiSession,
  fetchClosetAiSessions,
  streamClosetAiChat,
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
import { clearAiConsentDeclineCooldown, isAiConsentRequiredError } from '../../services/aiConsentGate.ts';
import { tx } from '../../utils/i18n.ts';
import { triggerHaptic } from '../../utils/nativeBridge.ts';
import ClosetAiConsentNotice, { getClosetAiConsentNotice } from './ClosetAiConsentNotice.tsx';
import { formatExcludedGarmentsNote } from '../common/aiConsentCopy.ts';
import { executeClosetAiA2uiAction } from './closetAiA2uiActions.ts';
import ClosetAiHistoryPanel from './ClosetAiHistoryPanel.tsx';
import ClosetAiMessageStream, {
  type ClosetAiChatMessage as ChatMessage,
  type ClosetAiGarmentSummary as GarmentSummary,
} from './ClosetAiMessageStream.tsx';
import {
  ClosetAiComposerDock,
  ClosetAiHeader,
  ClosetAiMinibar,
} from './ClosetAiSheetChrome.tsx';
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
  onEquipOutfitInStudio?: (garmentIds: number[], title?: string) => void;
  onClosetUpdated?: () => void;
  onOpenConnectorSettings?: () => void;
  showToast?: (message: string) => void;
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
  const base =
    record.providerUsed === 'managed_atelier_stylist' || record.answeredBy === 'rules'
      ? tx(lang, 'AI가 답하지 못해 간단한 옷장 규칙으로 답했어요', 'AI could not answer, so this uses simple closet rules')
      : tx(lang, '기본 AI', 'Managed AI');
  return [base, timePart].filter(Boolean).join(' · ');
}

function toChatMessages(records: ReadonlyArray<ClosetAiMessageRecord>, lang: 'ko' | 'en'): ChatMessage[] {
  return records.map((rec) => ({
    id: rec.id,
    role: rec.role,
    content: rec.content,
    suggestedGarmentIds: rec.suggestedGarmentIds || [],
    a2uiMessages: Array.isArray(rec.a2uiMessages) ? rec.a2uiMessages : [],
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
  onEquipOutfitInStudio,
  onClosetUpdated,
  onOpenConnectorSettings,
  showToast,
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
  const [streamingStatus, setStreamingStatus] = useState<string | null>(null);
  const [streamingA2uiMessages, setStreamingA2uiMessages] = useState<A2uiMessage[]>([]);
  const [exhaustedError, setExhaustedError] = useState<string | null>(null);
  const [consentNotice, setConsentNotice] = useState<string | null>(null);

  const streamEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const requestEpochRef = useRef(0);
  const activeAbortRef = useRef<AbortController | null>(null);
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

  const abortActiveStream = useCallback(() => {
    if (activeAbortRef.current) {
      activeAbortRef.current.abort();
      activeAbortRef.current = null;
    }
  }, []);

  useEffect(() => () => abortActiveStream(), [abortActiveStream]);

  const handleClose = useCallback(() => {
    abortActiveStream();
    requestEpochRef.current += 1;
    setSessionLoading(false);
    setSending(false);
    setViewMode('chat');
    setDockMode('compact');
    setStreamingStatus(null);
    setStreamingA2uiMessages([]);
    onClose();
  }, [abortActiveStream, onClose]);

  const syncCacheState = useCallback(
    (next: CachedClosetAiHistoryState) => {
      cacheRef.current = next;
      saveCachedClosetAiHistory(userId, next);
    },
    [userId]
  );

  const openSavedSession = useCallback(
    async (sessionId: string) => {
      abortActiveStream();
      const epoch = ++requestEpochRef.current;
      setSending(false); setStreamingStatus(null); setStreamingA2uiMessages([]);
      setHistoryError(null);
      setConsentNotice(null);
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
    [abortActiveStream, lang, syncCacheState]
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
  }, [messages.length, sending, streamingA2uiMessages.length, viewMode]);

  const pinnedRefinements = (() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const m = messages[i];
      if (m?.role === 'assistant' && !m.isError && m.a2uiMessages?.length) {
        return extractRefinementChoicesFromMessages(m.a2uiMessages);
      }
    }
    return [];
  })();

  const handleSend = useCallback(
    async (promptOverride?: string) => {
      const text = (promptOverride ?? draft).trim();
      if (!text || sending || sessionLoading) return;

      triggerHaptic('selection');
      clearAiConsentDeclineCooldown();
      abortActiveStream();
      const abortCtrl = new AbortController();
      activeAbortRef.current = abortCtrl;

      const sendEpoch = ++requestEpochRef.current;
      setViewMode('chat');
      setDockMode((prev) => (prev === 'minimized' ? 'compact' : prev));
      setExhaustedError(null);
      setConsentNotice(null);
      setHistoryError(null);
      setStreamingStatus(null);
      setStreamingA2uiMessages([]);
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

      const streamedA2uiBuffer: A2uiMessage[] = [];

      try {
        const res = await streamClosetAiChat(
          {
            message: text,
            sessionId: currentSessionForSend,
            history: nextHistory.slice(0, -1),
            closetKey,
            weather,
            lang,
          },
          {
            signal: abortCtrl.signal,
            onStatus: (st) => {
              if (requestEpochRef.current === sendEpoch && st.label) {
                setStreamingStatus(st.label);
              }
            },
            onA2uiMessage: (a2uiMsg) => {
              if (requestEpochRef.current !== sendEpoch) return;
              streamedA2uiBuffer.push(a2uiMsg);
              setStreamingA2uiMessages((prev) => [...prev, a2uiMsg]);
            },
          }
        );

        const isRuleAnswer = res.answeredBy === 'rules' || res.providerUsed === 'managed_atelier_stylist';
        const baseMetaLabel =
          res.providerUsed === 'openrouter_pkce'
            ? `OpenRouter · ${res.modelUsed} · ${tx(lang, '크레딧 차감 없음', '0 credits')}`
            : isRuleAnswer
              ? res.creditsCharged === 0
                ? tx(lang, 'AI가 답하지 못해 간단한 옷장 규칙으로 답했어요 · 크레딧 차감 없음', 'AI could not answer, so this uses simple closet rules · 0 credits used')
                : tx(lang, `AI가 답하지 못해 간단한 옷장 규칙으로 답했어요 · 잔여 ${res.creditsRemaining ?? 0}/${res.creditsTotal ?? 0}`, `AI could not answer, so this uses simple closet rules · ${res.creditsRemaining ?? 0}/${res.creditsTotal ?? 0} left`)
              : tx(lang, `기본 AI · 잔여 ${res.creditsRemaining ?? 0}/${res.creditsTotal ?? 0}`, `Managed AI · ${res.creditsRemaining ?? 0}/${res.creditsTotal ?? 0} left`);
        const metaLabel = [baseMetaLabel, formatExcludedGarmentsNote(res.excludedGarmentCount, lang)].filter(Boolean).join(' · ');

        const resolvedSessionId = res.sessionId || activeSessionId || `local_${Date.now()}`;
        const resolvedUpdatedAt = res.updatedAt || new Date().toISOString();
        const finalA2uiMessages =
          Array.isArray(res.a2uiMessages) && res.a2uiMessages.length > 0
            ? res.a2uiMessages
            : streamedA2uiBuffer;

        const persistedUserMsg: ChatMessage = {
          ...userMsg,
          id: res.userMessageId || tempUserId,
        };
        const assistantMsg: ChatMessage = {
          id: res.assistantMessageId || `a_${Date.now()}`,
          role: 'assistant',
          content: res.reply,
          suggestedGarmentIds: res.suggestedGarmentIds || [],
          a2uiMessages: finalA2uiMessages,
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
          a2uiMessages: m.a2uiMessages || [],
          ...(m.id === assistantMsg.id ? { answeredBy: res.answeredBy, providerUsed: res.providerUsed, modelUsed: res.modelUsed, creditsCharged: res.creditsCharged } : {}),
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
        const errorObj = err as {
          code?: string;
          status?: number;
          data?: { code?: string };
          message?: string;
          name?: string;
        };
        if (errorObj?.name === 'AbortError') return;
        if (isAiConsentRequiredError(err)) { setMessages(cleanPriorMessages); setDraft(text); setConsentNotice(getClosetAiConsentNotice(lang)); return; }
        const errorCode = errorObj?.code || errorObj?.data?.code;
        if (errorCode === 'AI_CREDITS_EXHAUSTED' || errorObj?.status === 402) {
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
        if (activeAbortRef.current === abortCtrl) {
          activeAbortRef.current = null;
        }
        if (requestEpochRef.current === sendEpoch) {
          setSending(false);
          setStreamingStatus(null);
          setStreamingA2uiMessages([]);
        }
      }
    },
    [
      abortActiveStream,
      activeSessionId,
      closetKey,
      draft,
      lang,
      messages,
      sending,
      sessionLoading,
      syncCacheState,
      weather,
    ]
  );

  const handleA2uiAction = useCallback(
    async (event: A2uiActionEvent) => {
      await executeClosetAiA2uiAction(event, {
        lang,
        closetKey,
        weather,
        garmentMap,
        onSelectGarment,
        onEquipOutfitInStudio,
        onClosetUpdated,
        showToast,
        onCloseAfterSelect: handleClose,
        onMinimizeAfterEquip: () => {
          setViewMode('chat');
          setDockMode('minimized');
        },
        onSendRefinement: (prompt) => {
          void handleSend(prompt);
        },
      });
    },
    [
      closetKey,
      garmentMap,
      handleClose,
      handleSend,
      lang,
      onClosetUpdated,
      onEquipOutfitInStudio,
      onSelectGarment,
      showToast,
      weather,
    ]
  );

  if (!open) return null;

  const quickPrompts = lang === 'en' ? QUICK_PROMPTS_EN : QUICK_PROMPTS_KO;

  const statusPillText = (() => {
    const closetWeatherContext = (() => {
      const countPart = tx(lang, `내 옷장 ${garments.length}벌`, `${garments.length} items`);
      const tempPart =
        weather && typeof weather.tempC === 'number'
          ? `${Math.round(weather.tempC)}°C${weather.condition ? ` ${weather.condition}` : ''}`
          : '';
      return [countPart, tempPart].filter(Boolean).join(' · ');
    })();

    if (!status) return closetWeatherContext;
    if (status.openRouter.connected) {
      const shortModel = status.openRouter.preferredModel.split('/').pop() || 'auto';
      return `OpenRouter · ${shortModel}`;
    }
    const { remaining, totalAllowance, isPro } = status.managedCredits;
    const creditPart = isPro
      ? tx(lang, `Pro ${remaining}/${totalAllowance}`, `Pro ${remaining}/${totalAllowance}`)
      : tx(lang, `무료 ${remaining}/${totalAllowance}`, `Free ${remaining}/${totalAllowance}`);
    return `${closetWeatherContext} · ${creditPart}`;
  })();

  const handleStartNewChat = () => {
    if (sending) return;
    triggerHaptic('selection');
    abortActiveStream();
    requestEpochRef.current += 1;
    setViewMode('chat');
    setDockMode((prev) => (prev === 'minimized' ? 'compact' : prev));
    setSessionLoading(false);
    setActiveSessionId(null);
    setMessages([]);
    setExhaustedError(null);
    setConsentNotice(null);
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
          <>
            <ClosetAiConsentNotice message={consentNotice} compact />
            <ClosetAiMinibar
            draft={draft}
            sending={sending}
            sessionLoading={sessionLoading}
            sessionCount={sessions.length}
            lang={lang}
            inputRef={inputRef}
            onDraftChange={setDraft}
            onSubmit={(e) => {
              e.preventDefault();
              void handleSend();
            }}
            onOpenHistory={() => {
              setDockMode('compact');
              setViewMode('history');
            }}
            onExpandCompact={() => setDockMode('compact')}
          />
          </>
        ) : (
          <>
            <ClosetAiHeader
              lang={lang}
              viewMode={viewMode}
              isExpanded={isExpanded}
              sending={sending}
              sessionCount={sessions.length}
              statusPillText={statusPillText}
              isConnectedDot={Boolean(status?.openRouter.connected || garments.length > 0)}
              showConnectorSettings={Boolean(onOpenConnectorSettings)}
              onToggleHistory={handleToggleHistory}
              onStartNewChat={handleStartNewChat}
              onToggleExpand={() =>
                setDockMode((prev) => (prev === 'expanded' ? 'compact' : 'expanded'))
              }
              onMinimize={() => {
                setViewMode('chat');
                setDockMode('minimized');
              }}
              onOpenConnectorSettings={
                onOpenConnectorSettings
                  ? () => {
                      handleClose();
                      onOpenConnectorSettings();
                    }
                  : undefined
              }
              onClose={handleClose}
            />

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
                  streamingStatus={streamingStatus}
                  streamingA2uiMessages={streamingA2uiMessages}
                  historyError={historyError}
                  lang={lang}
                  streamEndRef={streamEndRef}
                  onSendQuickPrompt={(chip) => void handleSend(chip)}
                  onOpenHistory={() => setViewMode('history')}
                  onSelectGarment={onSelectGarment}
                  onA2uiAction={handleA2uiAction}
                  onCloseAfterSelect={handleClose}
                />

                <ClosetAiConsentNotice message={consentNotice} />
                <ClosetAiComposerDock
                  lang={lang}
                  draft={draft}
                  sending={sending}
                  sessionLoading={sessionLoading}
                  exhaustedError={exhaustedError}
                  refinements={pinnedRefinements}
                  inputRef={inputRef}
                  onDraftChange={setDraft}
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleSend();
                  }}
                  onSendRefinement={(prompt) => void handleSend(prompt)}
                  onOpenConnectorSettings={
                    onOpenConnectorSettings
                      ? () => {
                          handleClose();
                          onOpenConnectorSettings();
                        }
                      : undefined
                  }
                />
              </>
            )}
          </>
        )}
      </div>
    </section>
  );
}

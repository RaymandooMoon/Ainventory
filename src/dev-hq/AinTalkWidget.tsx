import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import type { A2uiAgentToRendererMessage } from '../a2ui/index.ts';
import type { A2uiActionEvent } from '../a2ui/AtelierCatalog.tsx';
import { ainTalkLengthError } from '../shared/ainTalkLength.js';
import {
  clearSentDraft,
  getRoomDraft,
  isLatestFileChoice,
  nextFileChoices,
  startFileChoice,
  supportsApprovalEmail,
  unsavedRecordNotice,
  updateRoomDraft,
  type RoomDraft,
  type RoomDrafts,
} from './ainTalkComposer.ts';
import { AinTalkComposerRow } from './AinTalkComposerRow.tsx';
import { AinTalkMessageFeed } from './AinTalkMessageFeed.tsx';
import {
  dispatchAinTalkA2uiAction,
  readAinTalkAttachmentFile,
  streamAinTalkMessage,
} from './ainTalkA2uiActions.ts';
import {
  AIN_TALK_ROOMS,
  LAST_READ_STORAGE_KEY,
  buildAinTalkMessagesByRoom,
  countUnreadMessages,
  formatUnreadBadge,
  mergeAinTalkMessages,
  readInitialLastReadMap,
  type AinTalkRoomId,
  type AinTalkRoomMeta,
  type AinTalkServerMessage,
} from './ainTalkTypes.ts';
import type { DevHqLocale, DevHqSkinMode, SimDialogueEntry } from './devHqTypes';

export type { AinTalkRoomId, AinTalkServerMessage };

export interface AinTalkWidgetProps {
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  locale: DevHqLocale;
  skin: DevHqSkinMode;
  chairmanAuthenticated: boolean;
  chairmanToken: string;
  simDialogues: readonly SimDialogueEntry[];
  onFocusActor: (actorId: string) => void;
  onRequestChairmanLogin: () => void;
  onChairmanMessageSent?: (roomId: AinTalkRoomId, text: string) => void;
  apiBasePath?: string;
}

export const AinTalkWidget: React.FC<AinTalkWidgetProps> = ({
  open,
  onOpen,
  onClose,
  locale,
  skin,
  chairmanAuthenticated,
  chairmanToken,
  simDialogues,
  onFocusActor,
  onRequestChairmanLogin,
  onChairmanMessageSent,
  apiBasePath = '/api/dev-hq/ain-talk',
}) => {
  const isKo = locale === 'ko';
  const [view, setView] = useState<'list' | 'chat'>('list');
  const [activeRoomId, setActiveRoomId] = useState<AinTalkRoomId>('all-hands');
  const [serverMessages, setServerMessages] = useState<AinTalkServerMessage[]>([]);
  const [serverReadOk, setServerReadOk] = useState<boolean>(false);
  const [readError, setReadError] = useState<boolean>(false);
  const [lastReadMap, setLastReadMap] = useState<Partial<Record<AinTalkRoomId, number>>>(
    readInitialLastReadMap
  );
  const [drafts, setDrafts] = useState<RoomDrafts>({});
  const roomDraft = getRoomDraft(drafts, activeRoomId);
  const [mentionOpen, setMentionOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [streamingRoomId, setStreamingRoomId] = useState<AinTalkRoomId | null>(null);
  const [streamingText, setStreamingText] = useState('');
  const [streamingA2ui, setStreamingA2ui] = useState<A2uiAgentToRendererMessage[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [requestApprovalEmail, setRequestApprovalEmail] = useState<boolean>(true);
  const [approvalNotice, setApprovalNotice] = useState<string | null>(null);
  // One file choice per room: a newer choice or a cancel makes an older, slower read worthless.
  const fileChoiceRef = useRef<Partial<Record<AinTalkRoomId, number>>>({});
  const [readingFile, setReadingFile] = useState<Partial<Record<AinTalkRoomId, boolean>>>({});
  const [sheetHeightVh, setSheetHeightVh] = useState<number>(68);
  const [isSheetDragging, setIsSheetDragging] = useState<boolean>(false);
  const sheetDragRef = useRef<{
    pointerId: number;
    startY: number;
    startVh: number;
    lastDeltaY: number;
  } | null>(null);
  const feedEndRef = useRef<HTMLDivElement | null>(null);
  const fetchScopeRef = useRef<number>(0);
  const readNoRef = useRef(0);
  const shownReadRef = useRef(0);
  const streamAbortRef = useRef<AbortController | null>(null);

  const normalizedApiBase = apiBasePath.replace(/\/+$/, '');

  const emailAvailable = supportsApprovalEmail(normalizedApiBase);

  useEffect(() => {
    setDrafts({});
    fetchScopeRef.current += 1;
    streamAbortRef.current?.abort();
    setServerMessages([]);
    setServerReadOk(false);
    setReadError(false);
    // A file still being read, and an answer still arriving, belong to the sign-in before.
    fileChoiceRef.current = nextFileChoices(fileChoiceRef.current);
    setReadingFile({});
    setStreamingText('');
    setStreamingA2ui([]);
  }, [normalizedApiBase, chairmanToken, chairmanAuthenticated]);

  const loadMessages = useCallback(async () => {
    const scope = fetchScopeRef.current;
    const readNo = ++readNoRef.current;
    try {
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (chairmanToken) headers['X-Chairman-Token'] = chairmanToken;
      const res = await fetch(`${normalizedApiBase}/messages`, {
        credentials: 'include',
        headers,
      });
      if (scope !== fetchScopeRef.current) {
        void res.body?.cancel();
        return;
      }
      if (!res.ok) {
        if (readNo < shownReadRef.current) return;
        setServerReadOk(false);
        setReadError(true);
        return;
      }
      const data = (await res.json()) as { ok?: boolean; messages?: AinTalkServerMessage[] };
      if (scope !== fetchScopeRef.current) return;
      // A read that began before a newer read or a sent message holds an older list.
      if (readNo < shownReadRef.current) return;
      if (data.ok && Array.isArray(data.messages)) {
        shownReadRef.current = readNo;
        setServerMessages(data.messages);
        setServerReadOk(true);
        setReadError(false);
      } else {
        setServerReadOk(false);
        setReadError(true);
      }
    } catch {
      if (scope === fetchScopeRef.current && readNo >= shownReadRef.current) {
        setServerReadOk(false);
        setReadError(true);
      }
    }
  }, [chairmanToken, normalizedApiBase]);

  // Poll server messages even while closed so the bottom-right FAB unread badge stays live
  useEffect(() => {
    void loadMessages();
    const timer = window.setInterval(() => void loadMessages(), open ? 6000 : 12000);
    return () => {
      window.clearInterval(timer);
    };
  }, [open, chairmanAuthenticated, loadMessages]);

  const messagesByRoom = useMemo(
    () =>
      buildAinTalkMessagesByRoom({
        simDialogues,
        serverMessages,
        chairmanAuthenticated,
        locale,
      }),
    [simDialogues, serverMessages, chairmanAuthenticated, locale]
  );

  const activeRoomMeta =
    AIN_TALK_ROOMS.find((r) => r.id === activeRoomId) || AIN_TALK_ROOMS[0];
  const activeMessages = messagesByRoom[activeRoomId] || [];

  const markRoomRead = useCallback(
    (roomId: AinTalkRoomId) => {
      const msgs = messagesByRoom[roomId] || [];
      const maxSortMs = msgs.reduce((acc, m) => (m.sortMs > acc ? m.sortMs : acc), 0);
      const stamp = Math.max(maxSortMs, Date.now());
      setLastReadMap((prev) => {
        if ((prev[roomId] || 0) >= stamp) return prev;
        const next = { ...prev, [roomId]: stamp };
        try {
          window.localStorage.setItem(LAST_READ_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // Ignore storage errors
        }
        return next;
      });
    },
    [messagesByRoom]
  );

  const unreadByRoom = useMemo(() => {
    const counts: Record<AinTalkRoomId, number> = {
      'all-hands': 0,
      product: 0,
      design: 0,
      finance: 0,
      audit: 0,
      'ceo-dm': 0,
    };
    for (const room of AIN_TALK_ROOMS) {
      if (room.isPrivate && !chairmanAuthenticated) continue;
      const lastRead = lastReadMap[room.id] || 0;
      const msgs = messagesByRoom[room.id] || [];
      counts[room.id] = countUnreadMessages(msgs, lastRead);
    }
    return counts;
  }, [messagesByRoom, lastReadMap, chairmanAuthenticated]);

  const totalUnread = useMemo(
    () => Object.values(unreadByRoom).reduce((sum, n) => sum + n, 0),
    [unreadByRoom]
  );

  useEffect(() => {
    if (open && view === 'chat') {
      markRoomRead(activeRoomId);
      feedEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [open, view, activeRoomId, activeMessages.length, streamingText, markRoomRead]);

  useEffect(() => {
    return () => {
      streamAbortRef.current?.abort();
    };
  }, []);

  const showNotice = useCallback((msg: string) => {
    setApprovalNotice(msg);
    window.setTimeout(() => setApprovalNotice(null), 5000);
  }, []);

  const submitMessageText = useCallback(
    async (message: RoomDraft, quickPrompt = false) => {
      const cleanText = message.text.trim();
      const activeAttachment = message.attachment;
      const tooLong = ainTalkLengthError(message.text, locale);
      if (tooLong) {
        if (quickPrompt) setErrorMsg(tooLong);
        return;
      }
      if ((!cleanText && !activeAttachment) || sending) return;
      if (!chairmanAuthenticated) {
        onRequestChairmanLogin();
        return;
      }

      streamAbortRef.current?.abort();
      const controller = new AbortController();
      streamAbortRef.current = controller;

      setSending(true);
      setErrorMsg(null);
      setStreamingRoomId(activeRoomId);
      setStreamingText('');
      setStreamingA2ui([]);

      try {
        const outcome = await streamAinTalkMessage({
          roomId: activeRoomId,
          body: cleanText,
          requestApprovalEmail: emailAvailable && requestApprovalEmail,
          attachmentUrl: activeAttachment?.url || null,
          attachmentName: activeAttachment?.name || null,
          attachmentMime: activeAttachment?.mime || null,
          lang: locale,
          chairmanToken,
          apiBasePath: normalizedApiBase,
          signal: controller.signal,
          onTextDelta: (acc) => {
            if (!controller.signal.aborted) setStreamingText(acc);
          },
          onA2uiMessage: (msg) => {
            if (!controller.signal.aborted) setStreamingA2ui((prev) => [...prev, msg]);
          },
        });

        if (controller.signal.aborted) return;
        if (!outcome.ok) {
          setErrorMsg(outcome.error || (isKo ? '전송에 실패했습니다.' : 'Failed to send.'));
        } else {
          if (!quickPrompt) {
            setDrafts((prev) => clearSentDraft(prev, activeRoomId, message));
            setMentionOpen(false);
          }
          setErrorMsg(unsavedRecordNotice(outcome, isKo));
          if (outcome.approvalEmailSent) {
            showNotice(
              isKo
                ? '✓ 1클릭 승인 메일 서비스가 접수함'
                : '✓ 1-click approval email accepted by the mail service'
            );
          }
          const appended: AinTalkServerMessage[] = [];
          if (outcome.message) {
            const messageWithAttachment =
              outcome.message.attachmentUrl === undefined &&
              outcome.message.attachmentName &&
              activeAttachment?.url
                ? { ...outcome.message, attachmentUrl: activeAttachment.url }
                : outcome.message;
            appended.push(messageWithAttachment);
          }
          if (outcome.reply) appended.push(outcome.reply);
          if (appended.length > 0) {
            shownReadRef.current = ++readNoRef.current;
            setServerMessages((prev) => mergeAinTalkMessages(prev, appended));
          }
          onChairmanMessageSent?.(activeRoomId, cleanText || `[첨부] ${activeAttachment?.name || ''}`);
        }
      } catch {
        if (!controller.signal.aborted) {
          setErrorMsg(isKo ? '네트워크 오류가 발생했습니다.' : 'Network error.');
        }
      } finally {
        if (streamAbortRef.current === controller) {
          streamAbortRef.current = null;
        }
        setSending(false);
        setStreamingText('');
        setStreamingA2ui([]);
      }
    },
    [
      emailAvailable,
      sending,
      chairmanAuthenticated,
      onRequestChairmanLogin,
      activeRoomId,
      requestApprovalEmail,
      locale,
      chairmanToken,
      normalizedApiBase,
      isKo,
      showNotice,
      onChairmanMessageSent,
    ]
  );

  const handleA2uiAction = useCallback(
    async (event: A2uiActionEvent) => {
      setErrorMsg(null);
      return dispatchAinTalkA2uiAction(event, {
        locale,
        chairmanAuthenticated,
        chairmanToken,
        onFocusActor,
        onRequestChairmanLogin,
        onSendQuickPrompt: (prompt) => submitMessageText({ text: prompt, attachment: null }, true),
        onRefreshMessages: loadMessages,
        onNotify: showNotice,
        onError: (msg) => setErrorMsg(msg),
      });
    },
    [
      locale,
      chairmanAuthenticated,
      chairmanToken,
      onFocusActor,
      onRequestChairmanLogin,
      submitMessageText,
      loadMessages,
      showNotice,
    ]
  );

  const handleSheetGrabPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    sheetDragRef.current = {
      pointerId: e.pointerId,
      startY: e.clientY,
      startVh: sheetHeightVh,
      lastDeltaY: 0,
    };
    setIsSheetDragging(true);
  };

  const handleSheetGrabPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = sheetDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const vh = typeof window !== 'undefined' && window.innerHeight > 0 ? window.innerHeight : 800;
    const deltaY = e.clientY - drag.startY;
    drag.lastDeltaY = deltaY;
    const nextVh = Math.max(18, Math.min(98, drag.startVh - (deltaY / vh) * 100));
    setSheetHeightVh(nextVh);
  };

  const handleSheetGrabPointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = sheetDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    sheetDragRef.current = null;
    setIsSheetDragging(false);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore release errors
    }

    if (sheetHeightVh <= 30 || (drag.lastDeltaY > 120 && sheetHeightVh < 52)) {
      setSheetHeightVh(68);
      onClose();
      return;
    }
    if (sheetHeightVh >= 86) {
      setSheetHeightVh(98);
    }
  };

  const handleToggleFullHeight = () => {
    setSheetHeightVh((prev) => (prev >= 90 ? 68 : 98));
  };

  if (!open) {
    const badgeText = formatUnreadBadge(totalUnread);
    return (
      <button
        type="button"
        className="devhq-aintalk-fab"
        data-devhq-aintalk-fab="true"
        data-devhq-comms-btn="true"
        aria-label={
          totalUnread > 0
            ? isKo
              ? `AIN Talk 사내 메신저 열기 (미확인 ${badgeText}건)`
              : `Open AIN Talk (${badgeText} unread)`
            : isKo
              ? 'AIN Talk 사내 메신저 열기'
              : 'Open AIN Talk messenger'
        }
        onClick={onOpen}
      >
        {/* 초록 점은 서버에서 실제 메시지를 정상적으로 읽었을 때만 켭니다. */}
        <span
          className={`devhq-aintalk-fab-dot${serverReadOk && serverMessages.length > 0 ? '' : ' is-idle'}`}
          aria-hidden="true"
        />
        <svg
          className="devhq-aintalk-fab-icon"
          viewBox="0 0 24 24"
          width="18"
          height="18"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
        </svg>
        <span className="devhq-aintalk-fab-label">AIN Talk</span>
        {badgeText && (
          <span
            className="devhq-aintalk-unread-badge devhq-aintalk-unread-badge--fab"
            data-devhq-aintalk-unread="true"
          >
            {badgeText}
          </span>
        )}
      </button>
    );
  }

  const handleOpenRoom = (room: AinTalkRoomMeta) => {
    if (room.isPrivate && !chairmanAuthenticated) {
      onRequestChairmanLogin();
      return;
    }
    setActiveRoomId(room.id);
    setView('chat');
    setErrorMsg(null);
    markRoomRead(room.id);
  };

  const handleSelectAttachment = async (file: File) => {
    setErrorMsg(null);
    const scope = fetchScopeRef.current;
    const choice = startFileChoice(fileChoiceRef.current, activeRoomId);
    setReadingFile((prev) => ({ ...prev, [activeRoomId]: true }));
    const result = await readAinTalkAttachmentFile(file, isKo);
    if (!isLatestFileChoice(fileChoiceRef.current, activeRoomId, choice)) return;
    setReadingFile((prev) => ({ ...prev, [activeRoomId]: false }));
    if (scope !== fetchScopeRef.current) return;
    if (!result.ok) {
      setErrorMsg(result.error);
      return;
    }
    setDrafts((prev) => updateRoomDraft(prev, activeRoomId, { attachment: result.attachment }));
  };

  const handleRemoveAttachment = () => {
    startFileChoice(fileChoiceRef.current, activeRoomId);
    setReadingFile((prev) => ({ ...prev, [activeRoomId]: false }));
    setDrafts((prev) => updateRoomDraft(prev, activeRoomId, { attachment: null }));
  };

  const isFullExpanded = sheetHeightVh >= 92;
  const showsStream = chairmanAuthenticated && streamingRoomId === activeRoomId;

  return (
    <aside
      className={`devhq-aintalk-window ${isSheetDragging ? 'is-dragging' : ''} ${
        isFullExpanded ? 'is-expanded' : ''
      }`}
      data-devhq-aintalk="true"
      data-devhq-aintalk-view={view}
      role="dialog"
      aria-label="AIN Talk"
      style={{ height: `${sheetHeightVh}dvh` }}
    >
      <div
        className="devhq-aintalk-grab-bar devhq-aintalk-grab-bar--top"
        data-devhq-aintalk-grab-top="true"
        role="separator"
        aria-label={isKo ? '위아래로 드래그해 크기 조절 또는 닫기' : 'Drag up to expand or down to minimize'}
        title={isKo ? '위로 끝까지 올리기 · 아래로 내려 아이콘으로 접기' : 'Drag up to expand · down to minimize'}
        onPointerDown={handleSheetGrabPointerDown}
        onPointerMove={handleSheetGrabPointerMove}
        onPointerUp={handleSheetGrabPointerEnd}
        onPointerCancel={handleSheetGrabPointerEnd}
        onDoubleClick={handleToggleFullHeight}
      >
        <span className="devhq-aintalk-grab-pill" aria-hidden="true" />
      </div>

      {/* Header (Variant A: Room Title + CISA Tier Verification Pill) */}
      <div className="devhq-aintalk-head">
        <div className="devhq-aintalk-head-left">
          {view === 'chat' && (
            <button
              type="button"
              className="devhq-aintalk-back-btn"
              data-devhq-aintalk-back="true"
              aria-label={isKo ? '대화방 목록으로' : 'Back to rooms'}
              onClick={() => setView('list')}
            >
              ‹
            </button>
          )}
          <div className="devhq-aintalk-title-wrap">
            <span className="devhq-aintalk-title">
              {view === 'list'
                ? 'AIN Talk'
                : isKo
                  ? activeRoomMeta.titleKo
                  : activeRoomMeta.titleEn}
            </span>
            <span className="devhq-aintalk-sub">
              {view === 'list'
                ? isKo
                  ? '직원 16명 (연출)'
                  : '16 staff (staged)'
                : isKo
                  ? `구성 ${activeRoomMeta.membersCount}명 (연출)`
                  : `${activeRoomMeta.membersCount} roster (staged)`}
            </span>
          </div>
          <span
            className={`devhq-aintalk-tier-badge${chairmanAuthenticated ? '' : ' is-public'}`}
            data-devhq-aintalk-tier={chairmanAuthenticated ? 'chairman' : 'public_investor'}
          >
            <ShieldCheck size={11} aria-hidden="true" />
            <span>
              {chairmanAuthenticated
                ? isKo
                  ? '의장 인증됨'
                  : 'Chairman'
                : isKo
                  ? '공개 열람'
                  : 'Public'}
            </span>
          </span>
        </div>
        <div className="devhq-aintalk-head-actions">
          <button
            type="button"
            className="devhq-aintalk-close-btn"
            aria-label={
              isFullExpanded
                ? isKo
                  ? '기본 크기로'
                  : 'Restore size'
                : isKo
                  ? '최대로 펼치기'
                  : 'Expand to top'
            }
            title={isFullExpanded ? (isKo ? '기본 크기' : 'Restore') : isKo ? '최대로 펼치기' : 'Expand'}
            onClick={handleToggleFullHeight}
          >
            {isFullExpanded ? '▾' : '▴'}
          </button>
          <button
            type="button"
            className="devhq-aintalk-close-btn"
            aria-label={isKo ? 'AIN Talk 아이콘으로 접기' : 'Minimize AIN Talk'}
            onClick={onClose}
          >
            ✕
          </button>
        </div>
      </div>

      {readError && (
        <div className="devhq-aintalk-error" role="alert" data-devhq-aintalk-read-error="true">
          {isKo ? '불러오지 못했어요.' : "Couldn't load."}
        </div>
      )}

      {/* Screen 1: Room List */}
      {view === 'list' ? (
        <div className="devhq-aintalk-room-list" role="list">
          {AIN_TALK_ROOMS.map((room) => {
            const locked = room.isPrivate && !chairmanAuthenticated;
            const roomMsgs = messagesByRoom[room.id] || [];
            const latest = roomMsgs[roomMsgs.length - 1];
            const previewText = locked
              ? isKo
                ? '의장 로그인 후 열람할 수 있습니다'
                : 'Sign in as Chairman to view'
              : latest
                ? isKo
                  ? latest.bodyKo
                  : latest.bodyEn
                : '';

            return (
              <button
                key={room.id}
                type="button"
                role="listitem"
                className={`devhq-aintalk-room-row ${locked ? 'is-locked' : ''}`}
                data-devhq-aintalk-room={room.id}
                onClick={() => handleOpenRoom(room)}
              >
                <span className="devhq-aintalk-room-badge">{room.badge}</span>
                <span className="devhq-aintalk-room-info">
                  <span className="devhq-aintalk-room-top">
                    <span className="devhq-aintalk-room-name">
                      {isKo ? room.titleKo : room.titleEn}
                      {room.isPrivate && ' 🔒'}
                    </span>
                    <span className="devhq-aintalk-room-count">{room.membersCount}</span>
                    <span className="devhq-aintalk-room-time">{latest?.timeLabel || ''}</span>
                  </span>
                  <span className="devhq-aintalk-room-bottom">
                    <span className="devhq-aintalk-room-preview">{previewText}</span>
                    {!locked && unreadByRoom[room.id] > 0 && (
                      <span
                        className="devhq-aintalk-unread-badge"
                        data-devhq-aintalk-room-unread={room.id}
                      >
                        {formatUnreadBadge(unreadByRoom[room.id])}
                      </span>
                    )}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      ) : (
        /* Screen 2: Inside Chatroom with Inline A2UI 1.0 Surfaces */
        <>
          <AinTalkMessageFeed
            messages={activeMessages}
            locale={locale}
            skin={skin}
            sending={sending}
            streamingHere={sending && showsStream}
            streamingText={showsStream ? streamingText : ''}
            streamingA2ui={showsStream ? streamingA2ui : []}
            feedEndRef={feedEndRef}
            onFocusActor={onFocusActor}
            onA2uiAction={handleA2uiAction}
          />

          {errorMsg && (
            <div className="devhq-aintalk-error" role="alert">
              {errorMsg}
            </div>
          )}

          {chairmanAuthenticated ? (
            <AinTalkComposerRow
              locale={locale}
              draft={roomDraft}
              sending={sending}
              readingFile={Boolean(readingFile[activeRoomId])}
              emailAvailable={emailAvailable}
              requestApprovalEmail={requestApprovalEmail}
              approvalNotice={approvalNotice}
              mentionOpen={mentionOpen}
              onMentionOpenChange={setMentionOpen}
              onRequestApprovalEmailChange={setRequestApprovalEmail}
              onTextChange={(text) => setDrafts((prev) => updateRoomDraft(prev, activeRoomId, { text }))}
              onSelectFile={(file) => void handleSelectAttachment(file)}
              onRemoveAttachment={handleRemoveAttachment}
              onSend={() => void submitMessageText(roomDraft)}
            />
          ) : (
            <div className="devhq-aintalk-readonly">
              <span>
                {isKo
                  ? '의장 로그인 후 직접 대화할 수 있습니다'
                  : 'Sign in as Chairman to send messages'}
              </span>
              <button
                type="button"
                className="devhq-aintalk-login-btn"
                onClick={onRequestChairmanLogin}
              >
                {isKo ? '로그인' : 'Sign In'}
              </button>
            </div>
          )}
        </>
      )}

      <div
        className="devhq-aintalk-grab-bar devhq-aintalk-grab-bar--bottom"
        data-devhq-aintalk-grab-bottom="true"
        role="separator"
        aria-label={isKo ? '아래로 내려 아이콘으로 접기' : 'Drag down to minimize'}
        title={isKo ? '아래로 내려 아이콘으로 접기' : 'Drag down to minimize'}
        onPointerDown={handleSheetGrabPointerDown}
        onPointerMove={handleSheetGrabPointerMove}
        onPointerUp={handleSheetGrabPointerEnd}
        onPointerCancel={handleSheetGrabPointerEnd}
      >
        <span className="devhq-aintalk-grab-pill" aria-hidden="true" />
      </div>
    </aside>
  );
};

export default AinTalkWidget;

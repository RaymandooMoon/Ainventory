import type {
  ClosetAiMessageRecord,
  ClosetAiSessionSummary,
} from './alwaysOnAiService.ts';

export interface CachedClosetAiHistoryState {
  activeSessionId: string | null;
  sessions: ClosetAiSessionSummary[];
  messagesBySession: Record<string, ClosetAiMessageRecord[]>;
}

const STORAGE_PREFIX = 'ainventory_closet_ai_history_v1';
const MAX_CACHED_SESSIONS = 30;
const MAX_CACHED_MESSAGES_PER_SESSION = 60;

export function buildClosetAiHistoryStorageKey(userId?: number | string | null): string {
  const safeId = userId !== undefined && userId !== null && String(userId).trim() !== ''
    ? String(userId).trim()
    : 'guest';
  return `${STORAGE_PREFIX}:${safeId}`;
}

function emptyState(): CachedClosetAiHistoryState {
  return {
    activeSessionId: null,
    sessions: [],
    messagesBySession: {},
  };
}

function getStorageSafe(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export function loadCachedClosetAiHistory(
  userId?: number | string | null,
  storage?: Pick<Storage, 'getItem'> | null
): CachedClosetAiHistoryState {
  const store = storage ?? getStorageSafe();
  if (!store) return emptyState();
  try {
    const raw = store.getItem(buildClosetAiHistoryStorageKey(userId));
    if (!raw) return emptyState();
    const parsed = JSON.parse(raw) as Partial<CachedClosetAiHistoryState>;
    const sessions = Array.isArray(parsed.sessions) ? parsed.sessions.slice(0, MAX_CACHED_SESSIONS) : [];
    const messagesBySession: Record<string, ClosetAiMessageRecord[]> = {};
    if (parsed.messagesBySession && typeof parsed.messagesBySession === 'object') {
      for (const session of sessions) {
        const list = parsed.messagesBySession[session.id];
        if (Array.isArray(list)) {
          messagesBySession[session.id] = list.slice(-MAX_CACHED_MESSAGES_PER_SESSION);
        }
      }
    }
    const activeSessionId =
      typeof parsed.activeSessionId === 'string' && sessions.some((s) => s.id === parsed.activeSessionId)
        ? parsed.activeSessionId
        : null;
    return { activeSessionId, sessions, messagesBySession };
  } catch {
    return emptyState();
  }
}

export function saveCachedClosetAiHistory(
  userId: number | string | null | undefined,
  state: CachedClosetAiHistoryState,
  storage?: Pick<Storage, 'setItem'> | null
): void {
  const store = storage ?? getStorageSafe();
  if (!store) return;
  try {
    const trimmedSessions = state.sessions.slice(0, MAX_CACHED_SESSIONS);
    const keepIds = new Set(trimmedSessions.map((s) => s.id));
    const trimmedMessages: Record<string, ClosetAiMessageRecord[]> = {};
    for (const [sid, list] of Object.entries(state.messagesBySession)) {
      if (keepIds.has(sid) && Array.isArray(list)) {
        trimmedMessages[sid] = list.slice(-MAX_CACHED_MESSAGES_PER_SESSION);
      }
    }
    const payload: CachedClosetAiHistoryState = {
      activeSessionId: state.activeSessionId && keepIds.has(state.activeSessionId)
        ? state.activeSessionId
        : null,
      sessions: trimmedSessions,
      messagesBySession: trimmedMessages,
    };
    store.setItem(buildClosetAiHistoryStorageKey(userId), JSON.stringify(payload));
  } catch {
    // Ignore private-mode / storage quota errors gracefully
  }
}

export function clearCachedClosetAiHistory(
  userId?: number | string | null,
  storage?: Pick<Storage, 'removeItem'> | null
): void {
  const store = storage ?? getStorageSafe();
  if (!store) return;
  try {
    store.removeItem(buildClosetAiHistoryStorageKey(userId));
  } catch {
    // Ignore storage removal errors gracefully
  }
}

export function mergeRemoteAndCachedSessions(
  remoteSessions: ReadonlyArray<ClosetAiSessionSummary>,
  cachedState: CachedClosetAiHistoryState
): CachedClosetAiHistoryState {
  const sortedRemote = [...remoteSessions]
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
    .slice(0, MAX_CACHED_SESSIONS);
  const remoteIds = new Set(sortedRemote.map((s) => s.id));
  const messagesBySession: Record<string, ClosetAiMessageRecord[]> = {};
  for (const [sid, msgs] of Object.entries(cachedState.messagesBySession)) {
    if (remoteIds.has(sid)) {
      messagesBySession[sid] = msgs;
    }
  }
  const activeSessionId =
    cachedState.activeSessionId && remoteIds.has(cachedState.activeSessionId)
      ? cachedState.activeSessionId
      : sortedRemote[0]?.id ?? null;

  return {
    activeSessionId,
    sessions: sortedRemote,
    messagesBySession,
  };
}

export function upsertCachedSessionMessages(
  state: CachedClosetAiHistoryState,
  session: ClosetAiSessionSummary,
  messages: ReadonlyArray<ClosetAiMessageRecord>
): CachedClosetAiHistoryState {
  const nextSessions = [
    session,
    ...state.sessions.filter((s) => s.id !== session.id),
  ]
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
    .slice(0, MAX_CACHED_SESSIONS);

  return {
    activeSessionId: session.id,
    sessions: nextSessions,
    messagesBySession: {
      ...state.messagesBySession,
      [session.id]: messages.slice(-MAX_CACHED_MESSAGES_PER_SESSION),
    },
  };
}

export function removeCachedSession(
  state: CachedClosetAiHistoryState,
  sessionId: string
): CachedClosetAiHistoryState {
  const nextSessions = state.sessions.filter((s) => s.id !== sessionId);
  const nextMessagesBySession = { ...state.messagesBySession };
  delete nextMessagesBySession[sessionId];
  return {
    activeSessionId: state.activeSessionId === sessionId ? null : state.activeSessionId,
    sessions: nextSessions,
    messagesBySession: nextMessagesBySession,
  };
}

export function formatClosetChatTimestamp(
  isoString: string,
  lang: 'ko' | 'en' = 'ko',
  now: Date = new Date()
): string {
  if (!isoString) return '';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '';

  const pad2 = (n: number) => String(n).padStart(2, '0');
  const hhmm = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;

  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfDate = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const dayDiff = Math.round((startOfToday - startOfDate) / 86_400_000);

  if (dayDiff === 0) {
    return lang === 'en' ? `Today ${hhmm}` : `오늘 ${hhmm}`;
  }
  if (dayDiff === 1) {
    return lang === 'en' ? `Yesterday ${hhmm}` : `어제 ${hhmm}`;
  }
  const month = date.getMonth() + 1;
  const day = date.getDate();
  if (date.getFullYear() === now.getFullYear()) {
    return lang === 'en' ? `${month}/${day} ${hhmm}` : `${month}월 ${day}일 ${hhmm}`;
  }
  return `${date.getFullYear()}.${pad2(month)}.${pad2(day)}`;
}

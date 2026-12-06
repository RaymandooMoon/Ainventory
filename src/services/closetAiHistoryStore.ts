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

export function isDegenerateClosetAiReply(raw: string): boolean {
  const text = String(raw || '').trim();
  if (text.length < 48) return false;
  const citeCounts = new Map<string, number>();
  for (const match of text.matchAll(/\[#(\d+)\]/g)) {
    const next = (citeCounts.get(match[1]) || 0) + 1;
    if (next >= 5) return true;
    citeCounts.set(match[1], next);
  }
  if (/(.{8,90}?)\s*(?:\1\s*){2,}/su.test(text)) {
    return true;
  }
  const normalized = text.replace(/\s+/g, ' ');
  if (normalized.length >= 120) {
    const seen = new Map<string, number>();
    for (let i = 0; i <= normalized.length - 18; i += 6) {
      const chunk = normalized.slice(i, i + 18);
      const count = (seen.get(chunk) || 0) + 1;
      if (count >= 4) return true;
      seen.set(chunk, count);
    }
  }
  return text.length >= 260 && /\[#\d*$/.test(text);
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function formatClosetAiBubbleText(
  content: string,
  garmentMap: ReadonlyMap<number, { name?: string; brand?: string }>,
  lang: 'ko' | 'en' = 'ko'
): string {
  const raw = String(content || '').trim();
  if (!raw) return '';
  if (isDegenerateClosetAiReply(raw)) {
    return lang === 'en'
      ? 'This earlier response did not finish cleanly. Ask again and I will give you a fresh recommendation.'
      : '이전 응답이 정상적으로 마무리되지 않았습니다. 다시 질문해 주시면 깔끔하게 새로 추천해 드릴게요.';
  }

  let formatted = raw;
  formatted = formatted.replace(/\s*\(\[#(\d+)\]\)|\s*\[#(\d+)\]/g, (full, parenId, bareId, offset: number, source: string) => {
    const id = Number(parenId || bareId);
    const garment = garmentMap.get(id);
    if (!garment) return full;
    const label = [garment.brand, garment.name].filter(Boolean).join(' ').trim() || garment.name || '';
    if (!label) return '';
    const before = source.slice(Math.max(0, offset - label.length - 20), offset);
    const nameAlreadyMentioned =
      (garment.name && new RegExp(`${escapeRegExp(garment.name)}\\s*$`, 'i').test(before)) ||
      new RegExp(`${escapeRegExp(label)}\\s*$`, 'i').test(before);
    if (nameAlreadyMentioned) {
      return '';
    }
    const leadingSpace = full.startsWith(' ') ? ' ' : '';
    return `${leadingSpace}${label}`;
  });

  return formatted.replace(/[ \t]{2,}/g, ' ').trim();
}


import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { officeReadHeaders } from './officeReadToken.ts';
import { BOARD_ACTIVITY_COPY } from '../devHqCopy.ts';
import type { DevHqLiveTaskDto, DevHqLocale } from '../devHqTypes.ts';
import {
  BUBBLE_TTL_MS,
  boardSpeechView,
  type BoardSpeech,
  ACTIVITY_TTL_MS,
  boardActivityEntries,
  boardActivityView,
  type BoardActivityEntries,
  type BoardActivityView,
  isDevBoardDto,
  readBoardLock,
  type DevBoardDto,
  type DevBoardLock,
} from './devLiveBoardModel.ts';

const POLL_MS = 30_000;

export interface DevLiveBoardState {
  /** `loading` until the first answer; `locked` without a chairman session or view link. */
  readonly status: 'loading' | 'locked' | 'ready' | 'error';
  readonly board: DevBoardDto | null;
  /** Why the board is locked; only set while `status` is `locked`. */
  readonly lock: DevBoardLock | null;
  readonly now: number;
  readonly locale: DevHqLocale;
  readonly activity: BoardActivityView;
  readonly activityEntries: BoardActivityEntries;
  readonly recentEndedTasks: readonly DevHqLiveTaskDto[];
  readonly recentEndedStale: boolean;
  readonly recentEndedLastCheckedIso: string | null;
  readonly speech: BoardSpeech;
  readonly copy: typeof BOARD_ACTIVITY_COPY.ko;
  readonly refreshing: boolean;
  readonly refresh: () => void;
}

/** True when Google just sent this visitor back signed in (`?auth_result=google_…`). */
function returnedFromSignIn(): boolean {
  return new URLSearchParams(window.location.search).get('auth_result')?.startsWith('google_') ?? false;
}

/** Polls the board every 30 seconds while the tab is visible, and again right after signing in. */
export function useDevLiveBoard({
  enabled,
  signedIn,
  recentEndedTasks = [],
  recentEndedStale = false,
  recentEndedLastCheckedIso = null,
}: {
  enabled: boolean;
  signedIn: boolean;
  recentEndedTasks?: readonly DevHqLiveTaskDto[];
  recentEndedStale?: boolean;
  recentEndedLastCheckedIso?: string | null;
}): DevLiveBoardState {
  const [now, setNow] = useState(Date.now);
  // Advance server time with a monotonic clock, independent of the device's wall clock.
  const serverOrigin = useRef(0);
  const [status, setStatus] = useState<DevLiveBoardState['status']>('loading');
  const [board, setBoard] = useState<DevBoardDto | null>(null);
  const [lock, setLock] = useState<DevBoardLock | null>(null);
  const [cameBack] = useState<boolean>(returnedFromSignIn);
  /** Until one answer proves the session arrived; after that a refusal is an ordinary expiry. */
  const awaitingSession = useRef<boolean>(cameBack);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const abortRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef<number>(0);

  const load = useCallback(async (force: boolean) => {
    const seq = ++requestSeqRef.current;
    abortRef.current?.abort();
    const abort = new AbortController();
    abortRef.current = abort;
    setRefreshing(true);
    try {
      const res = await fetch(`/api/office-platform/v1/tenants/invtry-hq/dev-board${force ? '?refresh=1' : ''}`, {
        credentials: 'include',
        cache: 'no-store',
        headers: officeReadHeaders(),
        signal: abort.signal,
      });
      const refused = res.status === 401 || res.status === 403;
      const data: unknown = res.ok || refused ? await res.json().catch(() => null) : null;
      if (abort.signal.aborted || seq !== requestSeqRef.current) return;
      if (refused) {
        setBoard(null);
        const next = readBoardLock(data, awaitingSession.current);
        if (next.kind === 'other_account') awaitingSession.current = false;
        setLock(next);
        setStatus('locked');
      } else if (isDevBoardDto(data)) {
        awaitingSession.current = false;
        const generated = Date.parse(data.generatedAtIso);
        serverOrigin.current = generated - performance.now();
        setNow(generated);
        setBoard(data);
        setStatus('ready');
      } else {
        // The last board stays on screen with its own measured times.
        setStatus('error');
      }
    } catch {
      if (!abort.signal.aborted && seq === requestSeqRef.current) setStatus('error');
    } finally {
      if (!abort.signal.aborted && seq === requestSeqRef.current) setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (!cameBack) return;
    // The result is read once; a shared or reloaded address should not repeat it.
    const url = new URL(window.location.href);
    url.searchParams.delete('auth_result');
    window.history.replaceState(window.history.state, '', url);
  }, [cameBack]);

  useEffect(() => {
    if (!enabled) return undefined;
    void load(false);
    const tick = () => {
      if (document.visibilityState === 'visible') void load(false);
    };
    const timer = window.setInterval(tick, POLL_MS);
    document.addEventListener('visibilitychange', tick);
    return () => {
      abortRef.current?.abort();
      // Signing out (or in) must not leave the other reader's board on screen.
      setBoard(null);
      setStatus('loading');
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [enabled, signedIn, load]);

  const refresh = useCallback(() => void load(true), [load]);
  // A successful board response is the authority, including Google sessions independent
  // of the legacy HQ session flag. A refused response always clears the private view.
  const unlocked = enabled && board !== null;
  const locale: DevHqLocale = new URLSearchParams(window.location.search).get('lang') === 'en' ? 'en' : 'ko';
  const snapshot = board?.activity;
  const lines = board?.lines;
  const speakersWithLines = board?.speakersWithLines;
  const speech = useMemo(
    () => boardSpeechView(lines, unlocked, now, speakersWithLines),
    [lines, speakersWithLines, unlocked, now],
  );
  const activity = useMemo(() => boardActivityView(snapshot, unlocked, now, locale), [snapshot, unlocked, locale, now]);
  const activityEntries = useMemo(
    () => boardActivityEntries(snapshot, unlocked, now, locale),
    [snapshot, unlocked, locale, now],
  );
  useEffect(() => {
    if (!unlocked) return;
    // Expire even during a slow or failed refresh, independently of the network poll.
    const stamps = snapshot ? [snapshot.writtenAtIso, ...Object.values(snapshot.actors).map(actor => actor.lastSeenIso)] : [];
    if (snapshot?.needsYouAtIso) stamps.push(snapshot.needsYouAtIso);
    const deadlines = stamps.map(iso => Date.parse(iso) + ACTIVITY_TTL_MS + 1).filter(ms => ms > now);
    for (const line of lines ?? []) {
      const expiry = Date.parse(line.atIso) + BUBBLE_TTL_MS + 1;
      if (expiry > now) deadlines.push(expiry);
    }
    if (!deadlines.length) return;
    const serverNow = () => serverOrigin.current + performance.now();
    const delay = Math.min(now + POLL_MS, ...deadlines) - serverNow();
    const timer = window.setTimeout(() => setNow(serverNow()), Math.max(0, Math.ceil(delay)));
    return () => window.clearTimeout(timer);
  }, [snapshot, lines, unlocked, now]);
  return { status, board, lock, refreshing, refresh, locale, activity, activityEntries, recentEndedTasks, recentEndedStale, recentEndedLastCheckedIso, speech, now, copy: BOARD_ACTIVITY_COPY[locale] };
}

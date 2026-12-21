import { useCallback, useEffect, useRef, useState } from 'react';
import { officeReadHeaders } from './officeReadToken.ts';
import { isDevBoardDto, type DevBoardDto } from './devLiveBoardModel.ts';

const POLL_MS = 30_000;

export interface DevLiveBoardState {
  /** `loading` until the first answer; `locked` without a chairman session or view link. */
  readonly status: 'loading' | 'locked' | 'ready' | 'error';
  readonly board: DevBoardDto | null;
  readonly refreshing: boolean;
  readonly refresh: () => void;
}

/** Polls the board every 30 seconds while the tab is visible, and again right after signing in. */
export function useDevLiveBoard({ enabled, signedIn }: { enabled: boolean; signedIn: boolean }): DevLiveBoardState {
  const [status, setStatus] = useState<DevLiveBoardState['status']>('loading');
  const [board, setBoard] = useState<DevBoardDto | null>(null);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const abortRef = useRef<AbortController | null>(null);

  const load = useCallback(async (force: boolean) => {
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
      const data: unknown = res.ok ? await res.json() : null;
      if (abort.signal.aborted) return;
      if (res.status === 401 || res.status === 403) {
        setBoard(null);
        setStatus('locked');
      } else if (isDevBoardDto(data)) {
        setBoard(data);
        setStatus('ready');
      } else {
        // The last board stays on screen with its own measured times.
        setStatus('error');
      }
    } catch {
      if (!abort.signal.aborted) setStatus('error');
    } finally {
      if (!abort.signal.aborted) setRefreshing(false);
    }
  }, []);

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
  return { status, board, refreshing, refresh };
}

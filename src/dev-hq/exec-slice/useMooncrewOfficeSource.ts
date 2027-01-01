/**
 * `?source=mooncrew`: the executive suite shows the signed-in Mooncrew user's workspace instead of
 * the iNVTRY executives. Reads the HQ API (session cookie), pushes a pack, bridge events and status
 * pills into the suite, and re-reads at once when the realtime socket announces a change. Polling
 * stays as the fallback (15 s without a socket, 60 s with one). No office-platform calls are made.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import { HQ_CLIENT_BRAND } from '../../hq/hqBrand.ts';
import type { OfficePackManifest } from '../../office-platform/officePackSchema.ts';
import type { ExecSuiteController } from './execSuiteTypes.ts';
import { createLatestPollGuard } from './execLiveTelemetryBridge.ts';
import {
  MOONCREW_POLL_MS,
  applyMooncrewOfficeLoad,
  isMooncrewRefreshMessage,
  type MooncrewOfficeAgent,
  type MooncrewOfficeApproval,
  type MooncrewOfficeSnapshot,
} from './mooncrewOfficeBridge.ts';

export type MooncrewOfficeLoad =
  | { readonly kind: 'closed' | 'signed-out' | 'error' }
  | ({ readonly kind: 'ready'; readonly workspaceId: string } & MooncrewOfficeSnapshot);

const POLL_WITH_SOCKET_MS = 60_000;
const RECONNECT_MS = [2_000, 5_000, 15_000, 60_000] as const;
const PING_MS = 25_000;
/** Shorter than one poll: a read that hangs must end as an error, or the old status would stay on screen. */
export const MOONCREW_READ_TIMEOUT_MS = 10_000;

const HEADLINE_KO: Record<Exclude<MooncrewOfficeLoad['kind'], 'ready'>, string> = {
  closed: 'Mooncrew가 아직 열리지 않았습니다',
  'signed-out': 'Mooncrew에 로그인하면 내 AI 동료들이 이 사무실에 나타납니다',
  error: 'Mooncrew 사무실을 불러오지 못했습니다. 잠시 후 다시 시도합니다',
};

const HEADLINE_EN: Record<Exclude<MooncrewOfficeLoad['kind'], 'ready'>, string> = {
  closed: 'Mooncrew is not open yet',
  'signed-out': 'Sign in to Mooncrew to seat your AI crew in this office',
  error: 'Could not load the Mooncrew office. Retrying shortly',
};

export function mooncrewHeadlines(
  locale: 'ko' | 'en' = 'ko',
): Readonly<Record<Exclude<MooncrewOfficeLoad['kind'], 'ready'>, string>> {
  return locale === 'en' ? HEADLINE_EN : HEADLINE_KO;
}

const hqUrl = (path: string) => `${HQ_CLIENT_BRAND.apiBase}${path}`;

async function getJson<T>(
  fetchImpl: typeof fetch,
  path: string,
  signal?: AbortSignal
): Promise<{ status: number; body: T | null }> {
  const res = await fetchImpl(hqUrl(path), {
    credentials: 'same-origin',
    cache: 'no-store',
    ...(signal ? { signal } : {}),
  });
  return { status: res.status, body: res.ok ? ((await res.json()) as T) : null };
}

export async function loadMooncrewOffice(
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal
): Promise<MooncrewOfficeLoad> {
  try {
    const me = await getJson<{ workspaces: Array<{ id: string }> }>(fetchImpl, '/me', signal);
    if (me.status === 404) return { kind: 'closed' };
    if (me.status === 401) return { kind: 'signed-out' };
    const workspaceId = me.body?.workspaces[0]?.id;
    if (!workspaceId) return { kind: 'error' };
    const base = `/workspaces/${encodeURIComponent(workspaceId)}`;
    const [agents, approvals] = await Promise.all([
      getJson<{ agents: MooncrewOfficeAgent[] }>(fetchImpl, `${base}/agents`, signal),
      getJson<{ approvals: MooncrewOfficeApproval[] }>(fetchImpl, `${base}/approvals?status=pending`, signal),
    ]);
    if (!agents.body || !approvals.body) return { kind: 'error' };
    return { kind: 'ready', workspaceId, agents: agents.body.agents, approvals: approvals.body.approvals };
  } catch {
    return { kind: 'error' };
  }
}

/** Runs one Mooncrew load guarded against overlapping or canceled requests. */
export async function runLatestMooncrewLoad(opts: {
  readonly guard: ReturnType<typeof createLatestPollGuard>;
  readonly load?: (fetchImpl?: typeof fetch, signal?: AbortSignal) => Promise<MooncrewOfficeLoad>;
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
  readonly onApply: (load: MooncrewOfficeLoad) => void;
}): Promise<void> {
  const token = opts.guard.next();
  const loadFn = opts.load ?? loadMooncrewOffice;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<MooncrewOfficeLoad>((resolve) => {
    timer = setTimeout(() => resolve({ kind: 'error' }), opts.timeoutMs ?? MOONCREW_READ_TIMEOUT_MS);
  });
  const loaded = await Promise.race([loadFn(opts.fetchImpl, token.controller.signal), timedOut]);
  clearTimeout(timer);
  if (!opts.guard.isCurrent(token)) return;
  token.controller.abort(); // ends a read that is still hanging; no effect on a finished one
  opts.onApply(loaded);
}

/**
 * Lets one read run at a time. Asks that come while it runs share one follow-up read, so frequent
 * realtime events can neither keep canceling a slow read nor get lost.
 */
export function createSingleFlight(): (run: () => Promise<void>) => Promise<void> {
  let current: Promise<void> | null = null;
  let next: (() => Promise<void>) | null = null;
  const loop = async (first: () => Promise<void>): Promise<void> => {
    let run: (() => Promise<void>) | null = first;
    try {
      while (run) {
        next = null;
        await run();
        run = next;
      }
    } finally {
      current = null;
    }
  };
  return (run) => {
    if (current) {
      next = run;
      return current;
    }
    current = loop(run);
    return current;
  };
}

/**
 * One-time ticket → WebSocket. `'off'` when the server says realtime is not set up
 * (200 `{ realtime: false }`, or 503 from an older server): the office polls instead
 * and stops asking for tickets. `null` for a failure worth retrying.
 */
export async function openMooncrewSocket(workspaceId: string, fetchImpl: typeof fetch = fetch): Promise<WebSocket | 'off' | null> {
  try {
    const res = await fetchImpl(hqUrl(`/workspaces/${encodeURIComponent(workspaceId)}/ws-ticket`), {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'x-hq-request': '1' },
    });
    if (res.status === 503) return 'off';
    if (res.status !== 201 && res.status !== 200) return null;
    const body = (await res.json()) as { realtime?: unknown; url?: unknown; protocols?: unknown };
    if (body.realtime === false) return 'off';
    if (res.status !== 201) return null;
    if (typeof body.url !== 'string' || !/^wss?:\/\//.test(body.url) || !Array.isArray(body.protocols)) return null;
    return new WebSocket(body.url, body.protocols.map(String));
  } catch {
    return null;
  }
}

/** Keeps a socket open for the workspace; calls `onNudge` for events that change the office. */
function useMooncrewSocket(workspaceId: string | null, onNudge: () => void): boolean {
  const [live, setLive] = useState(false);
  useEffect(() => {
    if (!workspaceId) return undefined;
    let stopped = false;
    let attempt = 0;
    let socket: WebSocket | null = null;
    let retry: number | undefined;
    let ping: number | undefined;
    const connect = async () => {
      const opened = await openMooncrewSocket(workspaceId);
      if (opened === 'off') return undefined; // Realtime is not set up: stay on polling, no retry loop.
      socket = opened;
      if (stopped || !socket) {
        socket?.close();
        if (!stopped && !socket) retry = window.setTimeout(() => void connect(), RECONNECT_MS[Math.min(attempt++, RECONNECT_MS.length - 1)]);
        return undefined;
      }
      socket.onopen = () => {
        attempt = 0;
        setLive(true);
        ping = window.setInterval(() => socket?.send(JSON.stringify({ kind: 'ping' })), PING_MS);
      };
      socket.onmessage = (e) => {
        if (isMooncrewRefreshMessage(e.data)) onNudge();
      };
      socket.onclose = () => {
        setLive(false);
        window.clearInterval(ping);
        if (!stopped) retry = window.setTimeout(() => void connect(), RECONNECT_MS[Math.min(attempt++, RECONNECT_MS.length - 1)]);
      };
    };
    void connect();
    return () => {
      stopped = true;
      window.clearTimeout(retry);
      window.clearInterval(ping);
      socket?.close();
      setLive(false);
    };
  }, [workspaceId, onNudge]);
  return live;
}

export function useMooncrewOfficeSource(opts: {
  readonly enabled: boolean;
  readonly basePack: OfficePackManifest;
  readonly ctrlRef: MutableRefObject<ExecSuiteController | null>;
  readonly setPack: (pack: OfficePackManifest) => void;
  readonly setLatestHeadline: (text: string) => void;
  readonly locale?: 'ko' | 'en';
}) {
  const { enabled, basePack, ctrlRef, setPack, setLatestHeadline, locale = 'ko' } = opts;
  const [office, setOffice] = useState<MooncrewOfficeLoad | null>(null);
  const officeRef = useRef<MooncrewOfficeLoad | null>(null);
  officeRef.current = office;
  const localeRef = useRef<'ko' | 'en'>(locale);
  localeRef.current = locale;
  const prevRef = useRef<MooncrewOfficeSnapshot | null>(null);
  const rosterRef = useRef<string | null>(null);
  const pollGuardRef = useRef(createLatestPollGuard());
  const flightRef = useRef(createSingleFlight());
  const enabledRef = useRef(false);

  useEffect(() => {
    const guard = pollGuardRef.current;
    enabledRef.current = enabled;
    if (!enabled) {
      guard.cancel();
      return undefined;
    }
    return () => {
      enabledRef.current = false;
      guard.cancel();
    };
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    const current = officeRef.current;
    if (!current || current.kind === 'ready') return;
    setLatestHeadline(mooncrewHeadlines(locale)[current.kind]);
  }, [enabled, locale, setLatestHeadline]);

  const apply = useCallback(
    (load: MooncrewOfficeLoad) => {
      setOffice(load);
      const state = { prev: prevRef.current, rosterKey: rosterRef.current };
      applyMooncrewOfficeLoad({
        load,
        basePack,
        state,
        ctrl: ctrlRef.current,
        setPack,
        setLatestHeadline,
        headlines: mooncrewHeadlines(localeRef.current),
        locale: localeRef.current,
      });
      prevRef.current = state.prev;
      rosterRef.current = state.rosterKey;
    },
    [basePack, ctrlRef, setPack, setLatestHeadline]
  );

  const refresh = useCallback(async () => {
    if (!enabled) return;
    await flightRef.current(async () => {
      if (!enabledRef.current) return;
      await runLatestMooncrewLoad({ guard: pollGuardRef.current, onApply: apply });
    });
  }, [enabled, apply]);

  const workspaceId = office?.kind === 'ready' ? office.workspaceId : null;
  const live = useMooncrewSocket(enabled ? workspaceId : null, refresh);

  useEffect(() => {
    if (!enabled) return undefined;
    const first = window.setTimeout(() => void refresh(), 0);
    const timer = window.setInterval(() => void refresh(), live ? POLL_WITH_SOCKET_MS : MOONCREW_POLL_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [enabled, refresh, live]);

  return { office, live, refresh };
}

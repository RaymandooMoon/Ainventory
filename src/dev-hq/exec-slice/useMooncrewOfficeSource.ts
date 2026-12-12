/**
 * `?source=mooncrew`: the executive suite shows the signed-in Mooncrew user's workspace instead of
 * the iNVTRY executives. Polls the HQ API (session cookie) and feeds the suite's existing pack and
 * bridge-event inputs. No office-platform calls are made in this mode.
 */
import { useEffect, useRef } from 'react';
import type { MutableRefObject } from 'react';
import { HQ_CLIENT_BRAND } from '../../hq/hqBrand.ts';
import type { OfficePackManifest } from '../../office-platform/officePackSchema.ts';
import type { ExecSuiteController } from './execSuiteTypes.ts';
import {
  MOONCREW_POLL_MS,
  buildMooncrewOfficePack,
  mooncrewBridgeEvents,
  type MooncrewOfficeAgent,
  type MooncrewOfficeApproval,
  type MooncrewOfficeSnapshot,
} from './mooncrewOfficeBridge.ts';

export type MooncrewOfficeLoad =
  | { readonly kind: 'closed' | 'signed-out' | 'error' }
  | ({ readonly kind: 'ready'; readonly workspaceId: string } & MooncrewOfficeSnapshot);

const HEADLINE_KO: Record<Exclude<MooncrewOfficeLoad['kind'], 'ready'>, string> = {
  closed: 'Mooncrew가 아직 열리지 않았습니다',
  'signed-out': 'Mooncrew에 로그인하면 내 AI 동료들이 이 사무실에 나타납니다',
  error: 'Mooncrew 사무실을 불러오지 못했습니다. 잠시 후 다시 시도합니다',
};

async function getJson<T>(fetchImpl: typeof fetch, path: string): Promise<{ status: number; body: T | null }> {
  const res = await fetchImpl(`${HQ_CLIENT_BRAND.apiBase}${path}`, { credentials: 'same-origin', cache: 'no-store' });
  return { status: res.status, body: res.ok ? ((await res.json()) as T) : null };
}

export async function loadMooncrewOffice(fetchImpl: typeof fetch = fetch): Promise<MooncrewOfficeLoad> {
  try {
    const me = await getJson<{ workspaces: Array<{ id: string }> }>(fetchImpl, '/me');
    if (me.status === 404) return { kind: 'closed' };
    if (me.status === 401) return { kind: 'signed-out' };
    const workspaceId = me.body?.workspaces[0]?.id;
    if (!workspaceId) return { kind: 'error' };
    const base = `/workspaces/${encodeURIComponent(workspaceId)}`;
    const [agents, approvals] = await Promise.all([
      getJson<{ agents: MooncrewOfficeAgent[] }>(fetchImpl, `${base}/agents`),
      getJson<{ approvals: MooncrewOfficeApproval[] }>(fetchImpl, `${base}/approvals?status=pending`),
    ]);
    if (!agents.body || !approvals.body) return { kind: 'error' };
    return { kind: 'ready', workspaceId, agents: agents.body.agents, approvals: approvals.body.approvals };
  } catch {
    return { kind: 'error' };
  }
}

const rosterKey = (agents: readonly MooncrewOfficeAgent[]) => agents.map((a) => `${a.id}:${a.displayName}:${a.toolKind}`).join(',');

export function useMooncrewOfficeSource(opts: {
  readonly enabled: boolean;
  readonly basePack: OfficePackManifest;
  readonly ctrlRef: MutableRefObject<ExecSuiteController | null>;
  readonly setPack: (pack: OfficePackManifest) => void;
  readonly setLatestHeadline: (text: string) => void;
}) {
  const { enabled, basePack, ctrlRef, setPack, setLatestHeadline } = opts;
  const prevRef = useRef<MooncrewOfficeSnapshot | null>(null);
  const rosterRef = useRef<string | null>(null);

  useEffect(() => {
    if (!enabled) return undefined;
    let active = true;
    const tick = async () => {
      const load = await loadMooncrewOffice();
      const ctrl = ctrlRef.current;
      if (!active) return;
      if (load.kind !== 'ready') {
        setLatestHeadline(HEADLINE_KO[load.kind]);
        return;
      }
      const now = new Date();
      const pack = buildMooncrewOfficePack(basePack, load, now);
      if (rosterKey(load.agents) !== rosterRef.current) {
        rosterRef.current = rosterKey(load.agents);
        setPack(pack);
        ctrl?.applyOfficePack(pack);
      }
      if (!ctrl) return; // canvas not ready: diff again next poll so no event is lost
      for (const ev of mooncrewBridgeEvents(prevRef.current, load, now)) ctrl.handlePlatformBridgeEvent(ev);
      prevRef.current = load;
      if (load.agents.length === 0) setLatestHeadline('연결된 AI가 아직 없어요. /hq에서 첫 동료를 연결하세요');
    };
    void tick();
    const timer = window.setInterval(() => void tick(), MOONCREW_POLL_MS);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [enabled, basePack, ctrlRef, setPack, setLatestHeadline]);
}

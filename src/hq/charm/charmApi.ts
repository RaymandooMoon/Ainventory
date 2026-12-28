/** Fetch wrappers for the Charm view. Cookies carry the session; writes send the CSRF header. */
import { HQ_CLIENT_BRAND } from '../hqBrand.ts';
import { CHARM_WORK_PAGE } from './charmModel.ts';
import type { CharmApproval, CharmAuditEntry, CharmLifetimeProgress, CharmReportedStatus, CharmUsageRow, CharmWorkLogEntry } from './charmModel.ts';

export interface CharmAgent {
  id: string;
  displayName: string;
  toolKind: string;
  appearance: Record<string, string> | null;
  appearanceReason: string | null;
  reportedStatus?: CharmReportedStatus | null;
  progress?: CharmLifetimeProgress | null;
}

export interface CharmData {
  workspaceId: string;
  agents: CharmAgent[];
  approvals: CharmApproval[];
  usage: CharmUsageRow[];
  audit: CharmAuditEntry[];
  auditForbidden?: boolean;
  workLog: CharmWorkLogEntry[];
  workLogFailedAgentIds?: string[];
}

export type CharmLoadState =
  | { kind: 'closed' }
  | { kind: 'signed-out' }
  | { kind: 'error' }
  | ({ kind: 'ready' } & CharmData);

const api = (path: string) => `${HQ_CLIENT_BRAND.apiBase}${path}`;
const get = (fetchImpl: typeof fetch, path: string) => fetchImpl(api(path), { credentials: 'same-origin' });

async function readJson<T>(res: Response): Promise<T> {
  if (!res.ok) throw new Error(`HQ_${res.status}`);
  return (await res.json()) as T;
}

/** Viewers cannot read the audit log (403); flag it so the UI shows a permission notice instead of an empty list. */
async function readAudit(res: Response): Promise<{ entries: CharmAuditEntry[]; forbidden: boolean }> {
  if (res.status === 403) return { entries: [], forbidden: true };
  const json = await readJson<{ entries: CharmAuditEntry[] }>(res);
  return { entries: json.entries.map(({ id, actor, action, at }) => ({ id, actor, action, at })), forbidden: false };
}

/** Any refusal, 403 and 404 included, is a history that was not read, never an empty one. */
async function readWorkLog(res: Response): Promise<CharmWorkLogEntry[]> {
  const json = await readJson<{ entries: CharmWorkLogEntry[] }>(res);
  return Array.isArray(json.entries) ? json.entries : [];
}

const workLogUrl = (workspaceId: string, agentId: string) =>
  `/workspaces/${encodeURIComponent(workspaceId)}/work-log?agentId=${encodeURIComponent(agentId)}&limit=${CHARM_WORK_PAGE}`;

/** The next page of one AI's past work, older than `before`. */
export async function loadOlderCharmWork(
  workspaceId: string,
  agentId: string,
  before: string,
  fetchImpl: typeof fetch = fetch
): Promise<CharmWorkLogEntry[]> {
  return readWorkLog(await get(fetchImpl, `${workLogUrl(workspaceId, agentId)}&before=${encodeURIComponent(before)}`));
}

async function loadWorkspaceData(fetchImpl: typeof fetch, workspaceId: string): Promise<CharmData> {
  const base = `/workspaces/${encodeURIComponent(workspaceId)}`;
  const [agents, approvals, usage, audit] = await Promise.all([
    get(fetchImpl, `${base}/agents`).then((r) => readJson<{ agents: CharmAgent[] }>(r)),
    get(fetchImpl, `${base}/approvals?status=pending`).then((r) => readJson<{ approvals: CharmApproval[] }>(r)),
    get(fetchImpl, `${base}/usage?days=14`).then((r) => readJson<{ usage: CharmUsageRow[] }>(r)),
    get(fetchImpl, `${base}/audit?limit=200`).then(readAudit),
  ]);
  const agentIds = [...new Set(agents.agents.map((agent) => agent.id))];
  const workLogResults = await Promise.allSettled(
    agentIds.map((agentId) =>
      get(fetchImpl, workLogUrl(workspaceId, agentId)).then(readWorkLog)
    )
  );
  const workLog: CharmWorkLogEntry[] = [];
  const workLogFailedAgentIds: string[] = [];
  workLogResults.forEach((result, i) => {
    if (result.status === 'fulfilled') {
      workLog.push(...result.value);
    } else {
      workLogFailedAgentIds.push(agentIds[i]);
    }
  });
  return {
    workspaceId,
    agents: agents.agents,
    approvals: approvals.approvals,
    usage: usage.usage,
    audit: audit.entries,
    auditForbidden: audit.forbidden,
    workLog,
    workLogFailedAgentIds,
  };
}

export async function loadCharmData(fetchImpl: typeof fetch = fetch): Promise<CharmLoadState> {
  try {
    const me = await get(fetchImpl, '/me');
    if (me.status === 404) return { kind: 'closed' };
    if (me.status === 401) return { kind: 'signed-out' };
    const meJson = await readJson<{ workspaces: Array<{ id: string }> }>(me);
    const workspaceId = meJson.workspaces[0]?.id;
    if (!workspaceId) return { kind: 'error' };
    return { kind: 'ready', ...(await loadWorkspaceData(fetchImpl, workspaceId)) };
  } catch {
    return { kind: 'error' };
  }
}

export async function decideCharmApproval(
  workspaceId: string,
  approvalId: string,
  decision: 'approved' | 'rejected',
  fetchImpl: typeof fetch = fetch
): Promise<void> {
  const res = await fetchImpl(api(`/workspaces/${encodeURIComponent(workspaceId)}/approvals/${encodeURIComponent(approvalId)}/decision`), {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json', 'x-hq-request': '1' },
    body: JSON.stringify({ decision }),
  });
  if (!res.ok) throw new Error(`HQ_DECISION_${res.status}`);
}

export type CharmDecisionError = 'role' | 'already-decided' | 'other';

/** Maps a failed decision to what the user is told: only 403 means "not your role". */
export function charmDecisionError(error: unknown): CharmDecisionError {
  const message = error instanceof Error ? error.message : '';
  if (message === 'HQ_DECISION_403') return 'role';
  if (message === 'HQ_DECISION_409') return 'already-decided';
  return 'other';
}

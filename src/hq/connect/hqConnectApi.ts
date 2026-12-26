/** Thin fetch wrappers for /connect. Cookies carry the session; writes send the CSRF header. */
import { HQ_CLIENT_BRAND } from '../hqBrand.ts';
import type { MooncrewReportedStatus } from '../../dev-hq/exec-slice/mooncrewOfficeBridge.ts';
import type { ConnectSnippet } from './connectSnippets.ts';

export interface HqAgentSummary {
  id: string;
  displayName: string;
  toolKind: string;
  appearance: Record<string, string> | null;
  character?: string | null;
  reportedStatus?: MooncrewReportedStatus | null;
  checkedInWithCurrentKey?: boolean;
  appearanceProposal?: unknown;
  progress?: { lastActiveDay: string | null } | null;
}

export type HqLoadState =
  | { kind: 'closed' }
  | { kind: 'signed-out' }
  | { kind: 'error' }
  | { kind: 'ready'; workspaceId: string; agents: HqAgentSummary[] };

const api = (path: string) => `${HQ_CLIENT_BRAND.apiBase}${path}`;

export async function loadConnectState(fetchImpl: typeof fetch = fetch): Promise<HqLoadState> {
  try {
    const me = await fetchImpl(api('/me'), { credentials: 'same-origin' });
    if (me.status === 404) return { kind: 'closed' };
    if (me.status === 401) return { kind: 'signed-out' };
    if (!me.ok) return { kind: 'error' };
    const meJson = (await me.json()) as { workspaces: Array<{ id: string }> };
    const workspaceId = meJson.workspaces[0]?.id;
    if (!workspaceId) return { kind: 'error' };
    const ws = await fetchImpl(api(`/workspaces/${encodeURIComponent(workspaceId)}/agents`), { credentials: 'same-origin' });
    if (!ws.ok) return { kind: 'error' };
    const wsJson = (await ws.json()) as { agents: HqAgentSummary[] };
    return { kind: 'ready', workspaceId, agents: wsJson.agents };
  } catch {
    return { kind: 'error' };
  }
}

/** Records the age answer; resolves to the sign-in address of the provider the person started with, or null when the question has expired. */
export async function confirmSignupAge(fetchImpl: typeof fetch = fetch): Promise<string | null> {
  try {
    const res = await fetchImpl(api('/auth/age'), { method: 'POST', credentials: 'same-origin', headers: { 'x-hq-request': '1' } });
    if (!res.ok) return null;
    const { provider } = (await res.json()) as { provider?: unknown };
    return provider === 'google' || provider === 'github' ? api(`/auth/${provider}/start`) : null;
  } catch {
    return null;
  }
}

export async function issueAgentToken(workspaceId: string, agentId: string, fetchImpl: typeof fetch = fetch) {
  const res = await fetchImpl(api(`/workspaces/${encodeURIComponent(workspaceId)}/agents/${encodeURIComponent(agentId)}/token`), {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json', 'x-hq-request': '1' },
    body: '{}',
  });
  if (!res.ok) throw new Error(`HQ_TOKEN_${res.status}`);
  return (await res.json()) as { token: string; mcpPath: string; serverName: string };
}

export type SnippetUseOutcome = 'copied' | 'opened' | 'copy-failed' | 'ignored';

export async function runSnippetAction(
  snippet: Pick<ConnectSnippet, 'action' | 'value'>,
  writeClipboard?: ((text: string) => Promise<void>) | null
): Promise<SnippetUseOutcome> {
  if (snippet.action === 'open') return 'opened';
  if (snippet.action !== 'copy') return 'ignored';
  if (typeof writeClipboard !== 'function') return 'copy-failed';
  try {
    await writeClipboard(snippet.value);
    return 'copied';
  } catch {
    return 'copy-failed';
  }
}

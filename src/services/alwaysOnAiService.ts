import { apiFetch } from '../utils/api.ts';

export interface CuratedOpenRouterModel {
  id: string;
  labelKo: string;
  labelEn: string;
  tier: 'fast' | 'balanced' | 'premium';
}

export interface OpenRouterConnectionState {
  connected: boolean;
  keyPrefix: string | null;
  preferredModel: string;
  connectedAt: string | null;
  lastUsedAt: string | null;
  curatedModels: CuratedOpenRouterModel[];
}

export interface ManagedAiCreditState {
  periodYm: string;
  isPro: boolean;
  baseCredits: number;
  skillBonusCredits: number;
  totalAllowance: number;
  used: number;
  usedThisMonth?: number;
  remaining: number;
}

export interface ConnectedMcpClient {
  tokenId: string;
  clientId: string;
  clientName: string;
  scopes: string[];
  expiresAt: string;
  lastUsedAt: string | null;
  createdAt: string;
}

export interface AlwaysOnAiStatus {
  ok: boolean;
  activeMode: 'openrouter_pkce' | 'managed_credits';
  activeRoutingMode?: 'openrouter_pkce' | 'managed_credits';
  openRouter: OpenRouterConnectionState;
  managedCredits: ManagedAiCreditState;
  mcp: {
    endpointUrl: string;
    connectedClients: ConnectedMcpClient[];
  };
}

export interface ClosetChatHistoryTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface ClosetAiSessionSummary {
  id: string;
  closetKey: string;
  title: string;
  lastMessagePreview: string;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ClosetAiMessageRecord {
  id: string;
  sessionId: string;
  role: 'user' | 'assistant';
  content: string;
  suggestedGarmentIds: number[];
  providerUsed?: string;
  modelUsed?: string;
  creditsCharged?: number;
  metaLabel?: string;
  createdAt: string;
}

export interface ClosetChatResponse {
  ok: boolean;
  reply: string;
  providerUsed: 'openrouter_pkce' | 'managed_gemini' | 'managed_atelier_stylist';
  modelUsed: string;
  creditsCharged: number;
  creditsRemaining?: number;
  creditsTotal?: number;
  suggestedGarmentIds: number[];
  closetItemCount: number;
  sessionId?: string;
  sessionTitle?: string;
  updatedAt?: string;
  userMessageId?: string;
  assistantMessageId?: string;
  code?: string;
  error?: string;
}

export async function fetchAiConnectionStatus(): Promise<AlwaysOnAiStatus> {
  return apiFetch('/ai/status', { method: 'GET' }) as Promise<AlwaysOnAiStatus>;
}

export async function startOpenRouterPkce(callbackUrl?: string): Promise<{
  ok: boolean;
  stateId: string;
  authorizeUrl: string;
  expiresAt: string;
}> {
  return apiFetch('/ai/openrouter/start', {
    method: 'POST',
    body: JSON.stringify(callbackUrl ? { callbackUrl } : {}),
  }) as Promise<{
    ok: boolean;
    stateId: string;
    authorizeUrl: string;
    expiresAt: string;
  }>;
}

export async function exchangeOpenRouterPkce(
  code: string,
  stateId: string
): Promise<{
  ok: boolean;
  keyPrefix: string;
  preferredModel: string;
}> {
  return apiFetch('/ai/openrouter/exchange', {
    method: 'POST',
    body: JSON.stringify({ code, stateId }),
  }) as Promise<{
    ok: boolean;
    keyPrefix: string;
    preferredModel: string;
  }>;
}

export async function updateOpenRouterModel(modelId: string): Promise<{
  ok: boolean;
  preferredModel: string;
}> {
  return apiFetch('/ai/openrouter/model', {
    method: 'PATCH',
    body: JSON.stringify({ modelId }),
  }) as Promise<{
    ok: boolean;
    preferredModel: string;
  }>;
}

export async function disconnectOpenRouter(): Promise<{ ok: boolean }> {
  return apiFetch('/ai/openrouter', {
    method: 'DELETE',
  }) as Promise<{ ok: boolean }>;
}

export async function sendClosetAiChat(params: {
  message: string;
  sessionId?: string | null;
  history?: ClosetChatHistoryTurn[];
  closetKey?: string;
  weather?: { tempC?: number; condition?: string } | null;
  lang?: 'ko' | 'en';
}): Promise<ClosetChatResponse> {
  return apiFetch('/ai/closet-chat', {
    method: 'POST',
    body: JSON.stringify(params),
  }) as Promise<ClosetChatResponse>;
}

export async function fetchClosetAiSessions(params?: {
  closetKey?: string;
  limit?: number;
}): Promise<{ ok: boolean; sessions: ClosetAiSessionSummary[] }> {
  const qs = new URLSearchParams();
  if (params?.closetKey) qs.set('closetKey', params.closetKey);
  if (params?.limit) qs.set('limit', String(params.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return apiFetch(`/ai/closet-chat/sessions${suffix}`, {
    method: 'GET',
  }) as Promise<{ ok: boolean; sessions: ClosetAiSessionSummary[] }>;
}

export async function fetchClosetAiSession(sessionId: string): Promise<{
  ok: boolean;
  session: ClosetAiSessionSummary;
  messages: ClosetAiMessageRecord[];
}> {
  return apiFetch(`/ai/closet-chat/sessions/${encodeURIComponent(sessionId)}`, {
    method: 'GET',
  }) as Promise<{
    ok: boolean;
    session: ClosetAiSessionSummary;
    messages: ClosetAiMessageRecord[];
  }>;
}

export async function deleteClosetAiSession(
  sessionId: string
): Promise<{ ok: boolean; deleted: boolean; sessionId: string }> {
  return apiFetch(`/ai/closet-chat/sessions/${encodeURIComponent(sessionId)}`, {
    method: 'DELETE',
  }) as Promise<{ ok: boolean; deleted: boolean; sessionId: string }>;
}

export interface VerifiedMcpConsentRequest {
  requestId: string;
  clientId: string;
  clientName: string;
  redirectUri: string;
  scope: string;
  state: string;
  expiresAt: string;
}

export async function fetchMcpOAuthConsentRequest(
  requestId: string
): Promise<{ ok: boolean; consent: VerifiedMcpConsentRequest }> {
  return apiFetch(`/ai/mcp/consent/${encodeURIComponent(requestId)}`, {
    method: 'GET',
  }) as Promise<{ ok: boolean; consent: VerifiedMcpConsentRequest }>;
}

export async function approveMcpOAuthConsent(params: {
  consentRequestId?: string;
  clientId?: string;
  redirectUri?: string;
  codeChallenge?: string;
  codeChallengeMethod?: string;
  scope?: string;
}): Promise<{
  ok: boolean;
  code: string;
  redirectUri: string;
  scope: string;
  expiresAt: string;
}> {
  return apiFetch('/ai/mcp/authorize', {
    method: 'POST',
    body: JSON.stringify(
      params.consentRequestId
        ? { consentRequestId: params.consentRequestId }
        : {
            client_id: params.clientId,
            redirect_uri: params.redirectUri,
            code_challenge: params.codeChallenge,
            code_challenge_method: params.codeChallengeMethod || 'S256',
            scope: params.scope,
          }
    ),
  }) as Promise<{
    ok: boolean;
    code: string;
    redirectUri: string;
    scope: string;
    expiresAt: string;
  }>;
}

export async function fetchMcpConnectedClients(): Promise<{
  ok: boolean;
  clients: ConnectedMcpClient[];
}> {
  return apiFetch('/ai/mcp/clients', {
    method: 'GET',
  }) as Promise<{
    ok: boolean;
    clients: ConnectedMcpClient[];
  }>;
}

export async function revokeMcpConnectedClient(tokenId: string): Promise<{ ok: boolean }> {
  return apiFetch(`/ai/mcp/clients/${encodeURIComponent(tokenId)}`, {
    method: 'DELETE',
  }) as Promise<{ ok: boolean }>;
}

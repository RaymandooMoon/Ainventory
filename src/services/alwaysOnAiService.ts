import {
  ATELIER_CATALOG_ID,
  validateA2uiMessage,
  type A2uiMessage,
} from '../a2ui/index.ts';
import { getLocalTodayIso } from '../shared/calendarDateRules.js';
import {
  isAiConsentRequiredError,
  requestAiProcessingConsent,
} from './aiConsentGate.ts';
import {
  ApiError,
  apiFetch,
  getConfiguredApiBaseUrl,
  getStoredToken,
  isEffectivelyOffline,
  isStaticStandaloneWithoutApi,
} from '../utils/api.ts';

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
  a2uiMessages?: A2uiMessage[];
  answeredBy?: 'ai' | 'rules';
  providerUsed?: string;
  modelUsed?: string;
  creditsCharged?: number;
  metaLabel?: string;
  createdAt: string;
}

export interface ClosetChatResponse {
  ok: boolean;
  reply: string;
  answeredBy?: 'ai' | 'rules';
  providerUsed: 'openrouter_pkce' | 'managed_gemini' | 'managed_atelier_stylist';
  modelUsed: string;
  creditsCharged: number;
  creditsRemaining?: number;
  creditsTotal?: number;
  suggestedGarmentIds: number[];
  excludedGarmentCount?: number;
  a2uiSurfaceId?: string | null;
  a2uiMessages?: A2uiMessage[];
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

export interface ClosetChatStreamCallbacks {
  readonly onStatus?: (status: { stage?: string; label?: string }) => void;
  readonly onA2uiMessage?: (message: A2uiMessage) => void;
  readonly signal?: AbortSignal;
}

const MAX_SSE_BUFFER_BYTES = 262_144;

function sanitizeValidatedA2uiList(raw: unknown): A2uiMessage[] {
  if (!Array.isArray(raw)) return [];
  const out: A2uiMessage[] = [];
  for (const item of raw) {
    const check = validateA2uiMessage(item);
    if (check.ok && check.message) {
      out.push(check.message);
    }
  }
  return out;
}

export function parseSseFrames(buffer: string): {
  frames: Array<{ event: string; data: string }>;
  remainder: string;
} {
  const normalized = buffer.replace(/\r\n/g, '\n');
  const blocks = normalized.split('\n\n');
  const remainder = blocks.pop() ?? '';
  const frames: Array<{ event: string; data: string }> = [];

  for (const block of blocks) {
    if (!block.trim()) continue;
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const rawLine of block.split('\n')) {
      if (rawLine.startsWith('event:')) {
        eventName = rawLine.slice(6).trim() || 'message';
      } else if (rawLine.startsWith('data:')) {
        dataLines.push(rawLine.slice(5).trimStart());
      }
    }
    if (dataLines.length > 0) {
      frames.push({ event: eventName, data: dataLines.join('\n') });
    }
  }
  return { frames, remainder };
}

/**
 * Streams an Always-On Closet AI response over SSE (`POST /api/ai/closet-chat/stream`),
 * validating every incoming A2UI 1.0 message fail-closed before surfacing it to the UI.
 * Falls back cleanly to JSON `POST /api/ai/closet-chat` in static standalone mode or
 * when an older backend responds with non-SSE JSON.
 * Handles 428 AI_CONSENT_REQUIRED once (HTTP or SSE) because this path bypasses `apiFetch`.
 */
export async function streamClosetAiChat(
  params: {
    message: string;
    sessionId?: string | null;
    history?: ClosetChatHistoryTurn[];
    closetKey?: string;
    weather?: { tempC?: number; condition?: string } | null;
    lang?: 'ko' | 'en';
  },
  callbacks: ClosetChatStreamCallbacks = {}
): Promise<ClosetChatResponse> {
  try {
    return await streamClosetAiChatOnce(params, callbacks);
  } catch (err) {
    if (!isAiConsentRequiredError(err) || callbacks.signal?.aborted) throw err;
    const granted = await requestAiProcessingConsent();
    if (!granted || callbacks.signal?.aborted) throw err;
    return streamClosetAiChatOnce(params, callbacks);
  }
}

async function streamClosetAiChatOnce(
  params: {
    message: string;
    sessionId?: string | null;
    history?: ClosetChatHistoryTurn[];
    closetKey?: string;
    weather?: { tempC?: number; condition?: string } | null;
    lang?: 'ko' | 'en';
  },
  callbacks: ClosetChatStreamCallbacks = {}
): Promise<ClosetChatResponse> {
  if (isStaticStandaloneWithoutApi() || typeof fetch !== 'function') {
    const fallbackRes = await sendClosetAiChat(params);
    return {
      ...fallbackRes,
      a2uiMessages: sanitizeValidatedA2uiList(fallbackRes.a2uiMessages),
    };
  }
  if (isEffectivelyOffline()) {
    throw new ApiError(
      params.lang === 'en'
        ? 'Closet AI requires a live network connection.'
        : '오프라인 상태에서는 옷장 AI를 이용할 수 없습니다.',
      { status: 503, data: { code: 'OFFLINE_UNAVAILABLE' } }
    );
  }

  const controller = new AbortController();
  const timeoutId = globalThis.setTimeout(() => controller.abort(), 45_000);
  const externalSignal = callbacks.signal;
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;

  try {
    const token = getStoredToken();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream, application/json',
      'X-A2UI-Catalog': ATELIER_CATALOG_ID,
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const baseUrl = getConfiguredApiBaseUrl().replace(/\/$/, '');
    const resp = await fetch(`${baseUrl}/ai/closet-chat/stream`, {
      method: 'POST',
      headers,
      credentials: 'same-origin',
      signal: controller.signal,
      body: JSON.stringify(params),
    });

    const contentType = String(resp.headers.get('content-type') || '').toLowerCase();
    if (!resp.ok) {
      if (resp.status === 404 || resp.status === 405 || resp.status === 501) {
        const fallbackRes = await sendClosetAiChat(params);
        return {
          ...fallbackRes,
          a2uiMessages: sanitizeValidatedA2uiList(fallbackRes.a2uiMessages),
        };
      }
      const errJson = contentType.includes('application/json')
        ? ((await resp.json().catch(() => ({}))) as Record<string, unknown>)
        : {};
      throw new ApiError(
        typeof errJson.error === 'string' && errJson.error
          ? errJson.error
          : `요청 실패 (${resp.status})`,
        { status: resp.status, data: errJson }
      );
    }

    if (!contentType.includes('text/event-stream') || !resp.body) {
      if (contentType.includes('application/json')) {
        const jsonRes = (await resp.json()) as ClosetChatResponse;
        return {
          ...jsonRes,
          a2uiMessages: sanitizeValidatedA2uiList(jsonRes.a2uiMessages),
        };
      }
      const fallbackRes = await sendClosetAiChat(params);
      return {
        ...fallbackRes,
        a2uiMessages: sanitizeValidatedA2uiList(fallbackRes.a2uiMessages),
      };
    }

    reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finalOutcome: ClosetChatResponse | null = null;
    let streamError: ApiError | null = null;

    const handleFrame = (frame: { event: string; data: string }) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(frame.data);
      } catch {
        return;
      }

      if (frame.event === 'status' && parsed && typeof parsed === 'object') {
        const rec = parsed as { stage?: string; label?: string };
        callbacks.onStatus?.(rec);
        return;
      }

      if (frame.event === 'a2ui') {
        const check = validateA2uiMessage(parsed);
        if (check.ok && check.message) {
          callbacks.onA2uiMessage?.(check.message);
        }
        return;
      }

      if (frame.event === 'error' && parsed && typeof parsed === 'object') {
        const rec = parsed as Record<string, unknown>;
        streamError = new ApiError(
          typeof rec.error === 'string' && rec.error ? rec.error : '옷장 AI 응답을 불러오지 못했습니다.',
          { status: Number(rec.status) || 500, data: rec }
        );
        return;
      }

      if (frame.event === 'done' && parsed && typeof parsed === 'object') {
        const donePayload = parsed as ClosetChatResponse;
        finalOutcome = {
          ...donePayload,
          a2uiMessages: sanitizeValidatedA2uiList(donePayload.a2uiMessages),
        };
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (value) {
        buffer += decoder.decode(value, { stream: !done });
        if (buffer.length > MAX_SSE_BUFFER_BYTES) {
          throw new ApiError(
            params.lang === 'en'
              ? 'Closet AI stream exceeded maximum payload size.'
              : '옷장 AI 응답 크기가 허용 한도를 초과했습니다.',
            { status: 502, data: { code: 'STREAM_BUFFER_OVERFLOW' } }
          );
        }
        const { frames, remainder } = parseSseFrames(buffer);
        buffer = remainder;
        for (const f of frames) {
          handleFrame(f);
        }
      }
      if (done) break;
    }

    if (buffer.trim()) {
      const { frames } = parseSseFrames(`${buffer}\n\n`);
      for (const f of frames) {
        handleFrame(f);
      }
    }

    if (streamError) {
      throw streamError;
    }
    if (finalOutcome) {
      return finalOutcome;
    }

    throw new ApiError(
      params.lang === 'en'
        ? 'Closet AI stream ended before completion.'
        : '옷장 AI 응답이 중간에 종료되었습니다. 다시 시도해 주세요.',
      { status: 502, data: { code: 'STREAM_INCOMPLETE' } }
    );
  } finally {
    if (reader) {
      await reader.cancel().catch(() => {});
    }
    globalThis.clearTimeout(timeoutId);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export async function saveAiRecommendedOutfit(params: {
  closetOwner?: string;
  title: string;
  itemIds: number[];
  occasion?: string;
  memo?: string;
}): Promise<{ id?: number; ok?: boolean }> {
  return apiFetch('/outfits', {
    method: 'POST',
    body: JSON.stringify({
      closet_owner: params.closetOwner,
      title: params.title,
      occasion: params.occasion || '데일리',
      item_ids: params.itemIds,
      memo: params.memo || '옷장 AI 추천 코디',
    }),
  }) as Promise<{ id?: number; ok?: boolean }>;
}

export async function logAiWearToday(params: {
  closetOwner?: string;
  itemIds: number[];
  weatherSummary?: string;
  tempC?: number | null;
  note?: string;
}): Promise<{ id?: number; ok?: boolean }> {
  const todayStr = getLocalTodayIso(new Date());
  return apiFetch('/calendar', {
    method: 'POST',
    body: JSON.stringify({
      closet_owner: params.closetOwner,
      worn_date: todayStr,
      item_ids: params.itemIds,
      weather_summary: params.weatherSummary || '',
      temp_c: typeof params.tempC === 'number' ? params.tempC : null,
      note: params.note || '옷장 AI 추천 착용 기록',
      status: 'worn',
    }),
  }) as Promise<{ id?: number; ok?: boolean }>;
}

export async function recordAiShoppingPass(params: {
  closetOwner?: string;
  candidateName: string;
  category?: string;
  subcategory?: string;
  colorName?: string;
  colorHex?: string;
  price?: number;
  decision?: 'skip' | 'skipped' | 'wishlist';
}): Promise<{ persisted: boolean; checkId: number | null }> {
  const analyzed = (await apiFetch('/shopping/analyze', {
    method: 'POST',
    body: JSON.stringify({
      closet_owner: params.closetOwner,
      candidate_name: params.candidateName || '중복 체크 후보',
      category: params.category || 'outer',
      subcategory: params.subcategory || 'coat',
      color_name: params.colorName || '블랙',
      color_hex: params.colorHex || '#1C1C1E',
      price: Math.max(0, Math.round(Number(params.price || 0))),
      save_history: true,
    }),
  })) as { checkId?: number | null };

  const checkId = Number(analyzed?.checkId || 0);
  if (!Number.isSafeInteger(checkId) || checkId <= 0) {
    return { persisted: false, checkId: null };
  }

  const rawDecision = params.decision || 'skip';
  const normalizedDecision = rawDecision === 'skipped' ? 'skip' : rawDecision;
  await apiFetch('/shopping/decision', {
    method: 'POST',
    body: JSON.stringify({
      checkId,
      decision: normalizedDecision,
      addToCloset: false,
    }),
  });
  return { persisted: true, checkId };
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

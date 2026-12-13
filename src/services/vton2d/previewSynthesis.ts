import { apiFetch } from '../../utils/api.ts';
import type {
  NormalizedVtonProfile,
  VtonProviderId,
  VtonRenderTier,
  VtonStyleMode,
} from './types.ts';

export type VtonSafetyMode = 'standard' | 'editorial_modesty_lock';

export interface VtonPreviewRequest {
  readonly slots?: Record<string, unknown> | null;
  readonly profile?: Partial<NormalizedVtonProfile> | null;
  readonly avatarConfigHash?: string | null;
  readonly closet?: string | null;
  readonly styleMode?: VtonStyleMode;
  readonly nfe?: 1 | 2 | 4;
  readonly signal?: AbortSignal;
}

export interface VtonPreviewOutcome {
  readonly ok: boolean;
  readonly tier: VtonRenderTier;
  readonly provider: VtonProviderId;
  readonly fallbackToFlatLay: boolean;
  readonly imageUrl: string | null;
  readonly latencyMs: number;
  readonly nfe: number | null;
  readonly model: string | null;
  readonly fallbackReason: string | null;
  readonly safetyMode: VtonSafetyMode;
}

export interface VtonPhase0GateMetrics {
  readonly windowDays: number;
  readonly totalPreviewCalls: number;
  readonly totalFinalizeCalls: number;
  readonly exploreToFinalizeRatio: number;
  readonly projectedMonthlyPreviewCalls: number;
  readonly previewP50Ms: number;
  readonly previewP95Ms: number;
  readonly finalizeP95Ms: number;
  readonly retryRate: number;
  readonly providers: Readonly<Record<string, number>>;
  readonly phase1Ready: boolean;
  readonly blockers: readonly string[];
}

interface RawPreviewApiResponse {
  readonly ok?: boolean;
  readonly provider?: string;
  readonly tier?: string;
  readonly imageUrl?: string | null;
  readonly latencyMs?: number;
  readonly nfe?: number | null;
  readonly model?: string | null;
  readonly fallbackReason?: string | null;
  readonly safetyMode?: string;
}

export interface PreviewSynthesisDeps {
  readonly requestImpl?: (
    body: Record<string, unknown>,
    signal?: AbortSignal
  ) => Promise<RawPreviewApiResponse>;
}

const VALID_PROVIDERS: ReadonlySet<VtonProviderId> = new Set([
  'flatlay-lookbook',
  'gemini-fast-preview',
  'meanflow-preview',
  'gemini-vton',
]);

export function resolveVtonRenderTier(provider: VtonProviderId | string): VtonRenderTier {
  if (provider === 'gemini-vton') return 'final-360';
  if (provider === 'meanflow-preview' || provider === 'gemini-fast-preview') return 'fast-preview';
  return 'flatlay';
}

function normalizeProviderId(raw?: string | null): VtonProviderId {
  if (raw && VALID_PROVIDERS.has(raw as VtonProviderId)) {
    return raw as VtonProviderId;
  }
  return 'flatlay-lookbook';
}

function buildFlatLayPreviewFallback(reason: string, latencyMs: number): VtonPreviewOutcome {
  return {
    ok: false,
    tier: 'flatlay',
    provider: 'flatlay-lookbook',
    fallbackToFlatLay: true,
    imageUrl: null,
    latencyMs: Math.max(0, Math.round(latencyMs)),
    nfe: null,
    model: null,
    fallbackReason: reason,
    safetyMode: 'standard',
  };
}

function defaultPreviewRequest(
  body: Record<string, unknown>,
  signal?: AbortSignal
): Promise<RawPreviewApiResponse> {
  return apiFetch('/vton/preview', {
    method: 'POST',
    body: JSON.stringify(body),
    signal,
  }) as Promise<RawPreviewApiResponse>;
}

export async function synthesizeFastVtonPreview(
  request: VtonPreviewRequest,
  deps: PreviewSynthesisDeps = {}
): Promise<VtonPreviewOutcome> {
  const startedAt = Date.now();
  const payload = {
    slots: request.slots ?? {},
    profile: request.profile ?? {},
    avatarConfigHash: request.avatarConfigHash ?? null,
    closet: request.closet ?? null,
    styleMode: request.styleMode ?? 'photorealistic',
    nfe: request.nfe ?? 4,
  };
  const caller = deps.requestImpl ?? defaultPreviewRequest;

  try {
    const res = await caller(payload, request.signal);
    const provider = normalizeProviderId(res?.provider);
    const imageUrl = typeof res?.imageUrl === 'string' && res.imageUrl.trim() ? res.imageUrl : null;
    const isPreviewOk = Boolean(res?.ok && imageUrl && provider !== 'flatlay-lookbook');
    return {
      ok: isPreviewOk,
      tier: resolveVtonRenderTier(isPreviewOk ? provider : 'flatlay-lookbook'),
      provider: isPreviewOk ? provider : 'flatlay-lookbook',
      fallbackToFlatLay: !isPreviewOk,
      imageUrl: isPreviewOk ? imageUrl : null,
      latencyMs:
        typeof res?.latencyMs === 'number' && Number.isFinite(res.latencyMs)
          ? Math.max(0, Math.round(res.latencyMs))
          : Math.max(0, Date.now() - startedAt),
      nfe: typeof res?.nfe === 'number' && Number.isFinite(res.nfe) ? res.nfe : null,
      model: typeof res?.model === 'string' ? res.model : null,
      fallbackReason: isPreviewOk
        ? null
        : typeof res?.fallbackReason === 'string'
          ? res.fallbackReason
          : 'preview_unavailable',
      safetyMode:
        res?.safetyMode === 'editorial_modesty_lock' ? 'editorial_modesty_lock' : 'standard',
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'preview_request_failed';
    return buildFlatLayPreviewFallback(message, Date.now() - startedAt);
  }
}

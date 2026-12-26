/**
 * vton2d/asyncJobQueue.ts — Async VTON job queue submission, polling and session resume.
 * Extracted from the former monolithic src/services/vton2DService.ts, which now re-exports the public API.
 */
import { apiFetch } from '../../utils/api.ts';
import { tx } from '../../utils/i18n.ts';
import { vtonQuotaNotice } from '../../utils/vtonQuotaNotice.ts';
import type { VtonServerResponse } from './types.ts';

export interface AsyncVtonJobSnapshot {
  id: string;
  userId: number | null;
  status: 'queued' | 'running' | 'completed' | 'failed' | string;
  progressPct: number;
  stageLabel: string;
  // oxlint-disable-next-line typescript/no-explicit-any
  result?: Record<string, any> | null;
  errorMessage?: string | null;
  quotaUnits?: number;
  quotaCharged?: boolean;
  quotaRefunded?: boolean;
  quotaRefundSkippedReason?: string | null;
}

const ACTIVE_VTON_JOB_SESSION_KEY = 'ainventory_active_vton_job_v1';

export function getActiveVtonJobFromSession(): { jobId: string; startedAt: number } | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(ACTIVE_VTON_JOB_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { jobId?: string; startedAt?: number };
    if (!parsed?.jobId || Date.now() - Number(parsed.startedAt || 0) > 10 * 60 * 1000) {
      window.sessionStorage.removeItem(ACTIVE_VTON_JOB_SESSION_KEY);
      return null;
    }
    return { jobId: String(parsed.jobId), startedAt: Number(parsed.startedAt || Date.now()) };
  } catch {
    return null;
  }
}

export function clearActiveVtonJobSession(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(ACTIVE_VTON_JOB_SESSION_KEY);
  } catch {
    // ignore
  }
}

export async function submitAsyncVtonJob(
  // oxlint-disable-next-line typescript/no-explicit-any
  payload: Record<string, any>
): Promise<AsyncVtonJobSnapshot | null> {
  const res = await apiFetch<{ ok?: boolean; job?: AsyncVtonJobSnapshot }>('/vton/jobs', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  const job = res?.job || null;
  if (job?.id && typeof window !== 'undefined') {
    try {
      window.sessionStorage.setItem(
        ACTIVE_VTON_JOB_SESSION_KEY,
        JSON.stringify({ jobId: job.id, startedAt: Date.now() })
      );
    } catch {
      // ignore
    }
  }
  return job;
}

export async function pollVtonJobStatus(
  jobId: string,
  {
    onProgress,
    intervalMs = 1200,
    maxWaitMs = 95_000,
    signal,
  }: {
    onProgress?: (job: AsyncVtonJobSnapshot) => void;
    intervalMs?: number;
    maxWaitMs?: number;
    signal?: AbortSignal;
  } = {}
): Promise<AsyncVtonJobSnapshot> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < maxWaitMs) {
    if (signal?.aborted) {
      throw new Error('VTON job polling aborted');
    }
    const res = await apiFetch<{ ok?: boolean; job?: AsyncVtonJobSnapshot }>(
      `/vton/jobs/${encodeURIComponent(jobId)}`
    );
    const job = res?.job;
    if (!job) {
      throw new Error('VTON job not found');
    }
    onProgress?.(job);
    if (job.status === 'completed' || job.status === 'failed') {
      clearActiveVtonJobSession();
      return job;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error('VTON job polling timed out');
}

/**
 * Wave 5: Submits a VTON synthesis request through the resilient async job queue
 * (`POST /api/vton/jobs` -> poll until completed/failed) so mobile backgrounding
 * never drops results or loses AI quota. Automatically falls back to synchronous
 * `POST /api/vton/synthesize` if the async endpoint is unavailable (e.g. 404/405).
 */
export async function requestVtonViaAsyncQueue(
  // oxlint-disable-next-line typescript/no-explicit-any
  payload: Record<string, any>,
  {
    headers,
    signal,
    onProgress,
    preferAsync = true,
    lang = 'ko',
  }: {
    headers?: Record<string, string>;
    signal?: AbortSignal;
    onProgress?: (job: AsyncVtonJobSnapshot) => void;
    preferAsync?: boolean;
    lang?: string;
  } = {}
): Promise<VtonServerResponse> {
  const isSampleHeader =
    String(headers?.['X-Demo-Mode'] || headers?.['x-demo-mode'] || '').toLowerCase() === 'sample';
  const forceSync =
    typeof window !== 'undefined' &&
    Boolean((window as Window & { __ainventoryForceSyncVton?: boolean }).__ainventoryForceSyncVton);

  if (preferAsync && !isSampleHeader && !forceSync) {
    try {
      const created = await apiFetch<{ ok?: boolean; job?: AsyncVtonJobSnapshot }>('/vton/jobs', {
        method: 'POST',
        headers,
        signal,
        body: JSON.stringify(payload),
      });
      const job = created?.job || null;
      if (job?.id) {
        if (typeof window !== 'undefined') {
          try {
            window.sessionStorage.setItem(
              ACTIVE_VTON_JOB_SESSION_KEY,
              JSON.stringify({ jobId: job.id, startedAt: Date.now() })
            );
          } catch {
            // ignore storage errors
          }
        }
        onProgress?.(job);
        const finalJob =
          job.status === 'completed' || job.status === 'failed'
            ? job
            : await pollVtonJobStatus(job.id, { onProgress, signal });

        if (finalJob.status === 'completed' && finalJob.result) {
          const result = finalJob.result as Record<string, unknown>;
          const quotaCharged =
            typeof result.quotaCharged === 'boolean'
              ? result.quotaCharged
              : typeof finalJob.quotaCharged === 'boolean'
                ? finalJob.quotaCharged
                : undefined;
          const quotaRefunded =
            typeof result.quotaRefunded === 'boolean'
              ? result.quotaRefunded
              : typeof finalJob.quotaRefunded === 'boolean'
                ? finalJob.quotaRefunded
                : undefined;
          const skippedReason =
            typeof result.quotaRefundSkippedReason === 'string' &&
            result.quotaRefundSkippedReason.trim()
              ? result.quotaRefundSkippedReason.trim()
              : typeof finalJob.quotaRefundSkippedReason === 'string' &&
                  finalJob.quotaRefundSkippedReason.trim()
                ? finalJob.quotaRefundSkippedReason.trim()
                : undefined;
          return {
            ...result,
            ...(quotaCharged !== undefined ? { quotaCharged } : {}),
            ...(quotaRefunded !== undefined ? { quotaRefunded } : {}),
            ...(skippedReason !== undefined ? { quotaRefundSkippedReason: skippedReason } : {}),
          } as VtonServerResponse;
        }
        if (finalJob.status === 'failed') {
          const quotaRefunded =
            !isSampleHeader && typeof finalJob.quotaRefunded === 'boolean'
              ? finalJob.quotaRefunded
              : null;
          const quotaNote = vtonQuotaNotice(quotaRefunded !== null ? finalJob : null, lang);
          const baseMsg =
            finalJob.errorMessage ||
            tx(lang, '가상 피팅 생성에 실패했어요.', 'Virtual fitting failed.');
          const err = new Error(quotaNote ? `${baseMsg} ${quotaNote}` : baseMsg) as Error & {
            quotaRefunded?: boolean;
            quotaRefundSkippedReason?: string | null;
          };
          if (quotaRefunded !== null) {
            err.quotaRefunded = quotaRefunded;
            if (
              typeof finalJob.quotaRefundSkippedReason === 'string' &&
              finalJob.quotaRefundSkippedReason.trim()
            ) {
              err.quotaRefundSkippedReason = finalJob.quotaRefundSkippedReason.trim();
            }
          }
          throw err;
        }
      }
    } catch (err) {
      const status = Number((err as { status?: number })?.status || 0);
      // Graceful fallback only when async route is absent (404/405); rethrow real quota/conflict/auth errors
      if (status !== 404 && status !== 405) {
        throw err;
      }
    }
  }

  return apiFetch<VtonServerResponse>('/vton/synthesize', {
    method: 'POST',
    headers,
    signal,
    body: JSON.stringify(payload),
  });
}

/**
 * Wave 5: Checks sessionStorage on Studio mount for an interrupted in-flight VTON job
 * (e.g. mobile Safari/Capacitor reload) and polls it cleanly to completion/refund.
 */
export async function resumeActiveVtonJobIfAny(options?: {
  onProgress?: (job: AsyncVtonJobSnapshot) => void;
  signal?: AbortSignal;
}): Promise<AsyncVtonJobSnapshot | null> {
  const active = getActiveVtonJobFromSession();
  if (!active?.jobId) return null;
  try {
    return await pollVtonJobStatus(active.jobId, {
      onProgress: options?.onProgress,
      signal: options?.signal,
      intervalMs: 1400,
      maxWaitMs: 60_000,
    });
  } catch {
    clearActiveVtonJobSession();
    return null;
  }
}

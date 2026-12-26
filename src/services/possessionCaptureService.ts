import {
  ApiError,
  apiFetch,
  getConfiguredApiBaseUrl,
  getStoredToken,
  isSampleDemoMode,
} from '../utils/api';
import {
  isAiConsentRequiredError,
  requestAiProcessingConsent,
} from './aiConsentGate.ts';
import type {
  CategoryPriceBenchmark,
  ComputedGarmentInventoryGrade,
} from '../shared/inventoryRarityEngine';
import type {
  ActiveSkillPerks,
  AtelierTitleSpec,
  SkillTreeBranchSpec,
  SkillTreeNodeSpec,
} from '../shared/progressionEngine';

export type CaptureProofPurpose =
  | 'closet_register'
  | 'possession_verify'
  | 'store_check'
  | 'authenticity_check';

export interface CaptureProofSessionResponse {
  ok: boolean;
  challengeId: string;
  nonce: string;
  purpose: CaptureProofPurpose;
  garmentId: number | null;
  motionPromptCode: string;
  expiresAt: string;
  ttlSec: number;
  error?: string;
  code?: string;
}

export interface CaptureProofVerifyResponse {
  ok: boolean;
  challengeId: string;
  captureProofToken: string;
  livenessScore: number;
  imageSha256: string;
  error?: string;
  code?: string;
  spoofFlags?: string[];
}

export interface VerifyPossessionResponse {
  ok: boolean;
  garment: Record<string, unknown>;
  rarity: ComputedGarmentInventoryGrade;
  xpAward?: XpAwardSummary | null;
  progression?: ProgressionSnapshot;
  error?: string;
}

export interface XpAwardSummary {
  awarded: boolean;
  reason?: string | null;
  actionType: string;
  xpDelta: number;
  prevLevel: number;
  level: number;
  totalXp: number;
  leveledUp: boolean;
  levelsGained: number;
  skillPointsGained: number;
  bonusIAwarded: number;
  progressPct: number;
}

export interface ProgressionSkillNodeView extends SkillTreeNodeSpec {
  unlocked: boolean;
  canUnlock: boolean;
  canAllocate?: boolean;
  lockReasonKo?: string | null;
}

export interface ProgressionSnapshot {
  level: number;
  totalXp: number;
  currentLevelXp: number;
  nextLevelXp: number;
  xpIntoLevel: number;
  xpNeededForNext: number;
  progressPct: number;
  totalSkillPoints: number;
  spentSkillPoints: number;
  availableSkillPoints: number;
  isMaxLevel: boolean;
  respecCount: number;
  respecCostI: number;
  iBalance: number;
  activeTitle: AtelierTitleSpec;
  unlockedTitles: AtelierTitleSpec[];
  allTitles: AtelierTitleSpec[];
  allocations: Record<string, number>;
  activePerks: ActiveSkillPerks;
  branches: SkillTreeBranchSpec[];
  nodes: ProgressionSkillNodeView[];
  recentEvents: Array<{
    actionType: string;
    labelKo?: string;
    labelEn?: string;
    xpDelta: number;
    createdAt: string;
  }>;
}

export async function createCaptureProofSession(
  purpose: CaptureProofPurpose,
  garmentId?: number | null
): Promise<CaptureProofSessionResponse> {
  return apiFetch<CaptureProofSessionResponse>('/capture-proof/sessions', {
    method: 'POST',
    body: JSON.stringify({
      purpose,
      ...(garmentId ? { garmentId } : {}),
    }),
  });
}

export interface CaptureMotionTelemetry {
  pixelDelta: number;
  dx: number;
  dy: number;
  scaleRatio: number;
  gyroDelta?: number | null;
  durationMs: number;
}

export const CAPTURE_CHECK_UNAVAILABLE_CODE = 'CAPTURE_CHECK_UNAVAILABLE';

const EXPIRED_CHALLENGE_CODES = new Set([
  'CHALLENGE_EXPIRED',
  'CHALLENGE_NOT_FOUND',
  'CHALLENGE_ALREADY_USED',
]);

export function isCaptureCheckUnavailableError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as { data?: { code?: unknown; error?: unknown } };
  return (
    candidate.data?.code === CAPTURE_CHECK_UNAVAILABLE_CODE ||
    candidate.data?.error === CAPTURE_CHECK_UNAVAILABLE_CODE
  );
}

export function isCaptureChallengeExpiredError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as { status?: unknown; data?: { code?: unknown } };
  if (candidate.status === 410) return true;
  return typeof candidate.data?.code === 'string' && EXPIRED_CHALLENGE_CODES.has(candidate.data.code);
}

export function isCaptureSessionValid(
  expiresAt: string | number | null | undefined,
  nowMs = Date.now()
): boolean {
  if (expiresAt === null || expiresAt === undefined || expiresAt === '') return true;
  const parsedMs = typeof expiresAt === 'number' ? expiresAt : Date.parse(expiresAt);
  if (!Number.isFinite(parsedMs)) return true;
  return nowMs < parsedMs;
}

async function postCaptureVerifyOnce(
  body: string,
  fetchImpl: typeof globalThis.fetch,
  timeoutMs: number
): Promise<CaptureProofVerifyResponse> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = getStoredToken();
  if (isSampleDemoMode()) {
    headers['X-Demo-Mode'] = 'sample';
  } else if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const controller =
    typeof AbortController !== 'undefined' && timeoutMs > 0 ? new AbortController() : null;
  let didTimeout = false;
  const timerId =
    controller && timeoutMs > 0
      ? setTimeout(() => {
          didTimeout = true;
          controller.abort();
        }, timeoutMs)
      : null;
  try {
    const res = await fetchImpl(`${getConfiguredApiBaseUrl()}/capture-proof/verify`, {
      method: 'POST',
      credentials: 'same-origin',
      headers,
      body,
      signal: controller ? controller.signal : undefined,
    });
    const contentType = String(res.headers?.get?.('content-type') || '').toLowerCase();
    const isJson = contentType.includes('application/json');
    const data = isJson
      ? ((await res.json().catch(() => ({}))) as Record<string, unknown>)
      : ({} as Record<string, unknown>);
    if (!res.ok) {
      const errorMessage =
        typeof data.error === 'string' && data.error ? data.error : `요청 실패 (${res.status})`;
      throw new ApiError(errorMessage, {
        status: res.status,
        data,
        isBackendUnavailable:
          !isJson || res.status === 502 || res.status === 503 || res.status === 504,
      });
    }
    return data as unknown as CaptureProofVerifyResponse;
  } catch (err) {
    if (didTimeout) {
      throw new ApiError('서버 응답 시간이 초과되었습니다.', {
        status: 0,
        isTimeout: true,
        isBackendUnavailable: true,
      });
    }
    throw err;
  } finally {
    if (timerId !== null) clearTimeout(timerId);
  }
}

export async function verifyCaptureProofBurst(
  params: {
    challengeId: string;
    frameADataUrl: string;
    frameBDataUrl: string;
    cameraMeta: {
      deviceLabel: string;
      facingMode?: string;
      width?: number;
      height?: number;
      liveStream: boolean;
    };
    motionDelta?: number | null;
    motionTelemetry?: CaptureMotionTelemetry | null;
  },
  options?: {
    fetchImpl?: typeof globalThis.fetch;
    timeoutMs?: number;
  }
): Promise<CaptureProofVerifyResponse> {
  // Call fetch directly so apiFetch never queues 503 dual-frame payloads into IndexedDB.
  const fetchImpl = options?.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options?.timeoutMs ?? 15000;
  const body = JSON.stringify(params);
  try {
    return await postCaptureVerifyOnce(body, fetchImpl, timeoutMs);
  } catch (err) {
    if (!isAiConsentRequiredError(err)) throw err;
    const granted = await requestAiProcessingConsent();
    if (!granted) throw err;
    return postCaptureVerifyOnce(body, fetchImpl, timeoutMs);
  }
}

export async function verifyGarmentPossession(
  garmentId: number,
  captureProofToken: string
): Promise<VerifyPossessionResponse> {
  return apiFetch<VerifyPossessionResponse>(`/garments/${garmentId}/verify-possession`, {
    method: 'POST',
    body: JSON.stringify({ captureProofToken }),
    timeoutMs: 15000,
  });
}

export async function fetchInventoryBenchmarks(): Promise<Record<string, CategoryPriceBenchmark>> {
  const res = await apiFetch<{ ok?: boolean; benchmarks?: Record<string, CategoryPriceBenchmark> }>(
    '/inventory/benchmarks'
  );
  return res.benchmarks || {};
}

export async function fetchProgressionSnapshot(): Promise<ProgressionSnapshot | null> {
  const res = await apiFetch<{ ok?: boolean; progression?: ProgressionSnapshot }>('/progression');
  return res.progression || null;
}

export async function allocateAtelierSkill(skillId: string): Promise<{
  ok: boolean;
  allocatedSkill?: SkillTreeNodeSpec;
  progression?: ProgressionSnapshot;
  error?: string;
}> {
  return apiFetch('/progression/skills/allocate', {
    method: 'POST',
    body: JSON.stringify({ skillId }),
  });
}

export async function respecAtelierSkills(): Promise<{
  ok: boolean;
  spentI?: number;
  progression?: ProgressionSnapshot;
  error?: string;
}> {
  return apiFetch('/progression/skills/respec', {
    method: 'POST',
  });
}

export async function updateAtelierTitle(titleId: string): Promise<{
  ok: boolean;
  activeTitle?: AtelierTitleSpec;
  progression?: ProgressionSnapshot;
  error?: string;
}> {
  return apiFetch('/progression/title', {
    method: 'PATCH',
    body: JSON.stringify({ titleId }),
  });
}

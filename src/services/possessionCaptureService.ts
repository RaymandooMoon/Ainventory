import { apiFetch } from '../utils/api';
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

export async function verifyCaptureProofBurst(params: {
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
}): Promise<CaptureProofVerifyResponse> {
  return apiFetch<CaptureProofVerifyResponse>('/capture-proof/verify', {
    method: 'POST',
    body: JSON.stringify(params),
    timeoutMs: 15000,
  });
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

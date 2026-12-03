export type SkillBranchId = 'curator' | 'archivist' | 'economist';

export interface AtelierTitleSpec {
  readonly id: string;
  readonly minLevel: number;
  readonly nameKo: string;
  readonly nameEn: string;
}

export interface XpActionSpec {
  readonly actionType: string;
  readonly xp: number;
  readonly dailyCap: number;
  readonly labelKo: string;
  readonly labelEn: string;
}

export interface SkillTreeBranchSpec {
  readonly id: SkillBranchId;
  readonly nameKo: string;
  readonly nameEn: string;
  readonly subtitleKo: string;
  readonly subtitleEn: string;
  readonly accentDark: string;
  readonly accentLight: string;
}

export interface SkillTreeNodeSpec {
  readonly id: string;
  readonly branch: SkillBranchId;
  readonly tier: 1 | 2 | 3 | 4;
  readonly minLevel: number;
  readonly requires: string | null;
  readonly perkKey: string;
  readonly phaseStatus: 'live' | 'phase2_ai' | 'phase3_auth';
  readonly nameKo: string;
  readonly nameEn: string;
  readonly descKo: string;
  readonly descEn: string;
}

export interface LevelProgressSnapshot {
  readonly level: number;
  readonly totalXp: number;
  readonly currentLevelXp: number;
  readonly nextLevelXp: number;
  readonly xpIntoLevel: number;
  readonly xpNeededForNext: number;
  readonly progressPct: number;
  readonly totalSkillPoints: number;
  readonly isMaxLevel: boolean;
}

export interface ActiveSkillPerks {
  readonly paletteEye: boolean;
  readonly weatherOracle: boolean;
  readonly aiSynergy: boolean;
  readonly bonusMonthlyAiCredits: number;
  readonly runwayMuse: boolean;
  readonly tactileProof: boolean;
  readonly possessionXpMultiplier: number;
  readonly setResonance: boolean;
  readonly masterAppraiser: boolean;
  readonly runewordForging: boolean;
  readonly cpwInsight: boolean;
  readonly impulseShield: boolean;
  readonly impulseRewardMultiplier: number;
  readonly fabricAlchemist: boolean;
  readonly vaultPatron: boolean;
}

export const MAX_PROGRESSION_LEVEL: number;
export const SKILL_RESPEC_COST_I: number;
export const LEVEL_UP_REWARD_I: number;
export const ATELIER_TITLES: readonly AtelierTitleSpec[];
export const XP_ACTION_REWARDS: Readonly<Record<string, XpActionSpec>>;
export const SKILL_TREE_BRANCHES: readonly SkillTreeBranchSpec[];
export const SKILL_TREE_NODES: readonly SkillTreeNodeSpec[];
export const SKILL_NODE_BY_ID: Readonly<Record<string, SkillTreeNodeSpec>>;

export function xpRequiredForLevel(level: number): number;
export function computeLevelFromXp(rawTotalXp: number): LevelProgressSnapshot;
export function getUnlockedTitlesForLevel(level: number): readonly AtelierTitleSpec[];
export function resolveActiveAtelierTitle(
  level: number,
  preferredTitleId?: string | null
): AtelierTitleSpec;
export function canAllocateSkill(params: {
  level: number;
  totalSkillPoints: number;
  allocations?: Record<string, number>;
  skillId: string;
}): { ok: boolean; code: string | null; reasonKo?: string; node?: SkillTreeNodeSpec };
export function computeActiveSkillPerks(allocations?: Record<string, number>): ActiveSkillPerks;

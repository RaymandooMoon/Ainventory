/**
 * src/shared/progressionEngine.js
 * ---------------------------------------------------------------------------
 * Diablo II-inspired Atelier Level-Up (Lv.1-Lv.99) & 3-Branch Skill Tree
 * pure calculation engine shared by server (Node ESM) and frontend (React).
 *
 * Non-pay-to-win: progression is earned strictly through authentic wardrobe
 * curation, live possession verification, daily wear logging, impulse defense,
 * and verified authenticity milestones.
 */

export const MAX_PROGRESSION_LEVEL = 99;
export const SKILL_RESPEC_COST_I = 50;
export const LEVEL_UP_REWARD_I = 15;

export const ATELIER_TITLES = Object.freeze([
  Object.freeze({ id: 'apprentice', minLevel: 1, nameKo: '어프렌티스', nameEn: 'Apprentice' }),
  Object.freeze({ id: 'stylist', minLevel: 5, nameKo: '스타일리스트', nameEn: 'Stylist' }),
  Object.freeze({ id: 'curator', minLevel: 12, nameKo: '큐레이터', nameEn: 'Curator' }),
  Object.freeze({ id: 'archivist', minLevel: 25, nameKo: '아키비스트', nameEn: 'Archivist' }),
  Object.freeze({ id: 'maison_director', minLevel: 50, nameKo: '메종 디렉터', nameEn: 'Maison Director' }),
  Object.freeze({ id: 'grand_couturier', minLevel: 80, nameKo: '그랜드 쿠튀리에', nameEn: 'Grand Couturier' }),
]);

export const XP_ACTION_REWARDS = Object.freeze({
  garment_register: Object.freeze({
    actionType: 'garment_register',
    xp: 20,
    dailyCap: 5,
    labelKo: '신규 의류 등록',
    labelEn: 'Garment Registered',
  }),
  possession_verify: Object.freeze({
    actionType: 'possession_verify',
    xp: 40,
    dailyCap: 10,
    labelKo: '라이브 실물 인증 완료',
    labelEn: 'Live Physical Possession Verified',
  }),
  official_sync: Object.freeze({
    actionType: 'official_sync',
    xp: 25,
    dailyCap: 5,
    labelKo: '공식 실측 동기화',
    labelEn: 'Official Measurements Synced',
  }),
  wear_log: Object.freeze({
    actionType: 'wear_log',
    xp: 30,
    dailyCap: 1,
    labelKo: '오늘의 착장 기록',
    labelEn: 'Daily Outfit Logged',
  }),
  streak_7: Object.freeze({
    actionType: 'streak_7',
    xp: 80,
    dailyCap: 1,
    labelKo: '7일 연속 출석 달성',
    labelEn: '7-Day Attendance Streak',
  }),
  dormant_revive: Object.freeze({
    actionType: 'dormant_revive',
    xp: 45,
    dailyCap: 2,
    labelKo: '잠자는 옷 다시 입기',
    labelEn: 'Dormant Garment Revived',
  }),
  impulse_defend: Object.freeze({
    actionType: 'impulse_defend',
    xp: 35,
    dailyCap: 2,
    labelKo: '매장 중복 구매 방어',
    labelEn: 'Duplicate Purchase Avoided',
  }),
  ai_outfit_save: Object.freeze({
    actionType: 'ai_outfit_save',
    xp: 15,
    dailyCap: 2,
    labelKo: 'AI 추천 코디 저장',
    labelEn: 'AI Styled Outfit Saved',
  }),
  auth_rare: Object.freeze({
    actionType: 'auth_rare',
    xp: 120,
    dailyCap: 10,
    labelKo: '정품 감정 통과 (레어)',
    labelEn: 'Authenticated (Rare)',
  }),
  auth_set: Object.freeze({
    actionType: 'auth_set',
    xp: 200,
    dailyCap: 10,
    labelKo: '정품 세트 시너지 완성',
    labelEn: 'Authenticated Set Synergy',
  }),
  auth_unique: Object.freeze({
    actionType: 'auth_unique',
    xp: 350,
    dailyCap: 10,
    labelKo: '유니크 정품 감정 통과',
    labelEn: 'Authenticated (Unique)',
  }),
  retroactive_backfill: Object.freeze({
    actionType: 'retroactive_backfill',
    xp: 0,
    dailyCap: 1,
    labelKo: '기존 옷장 활동 소급 반영',
    labelEn: 'Legacy Wardrobe Backfill',
  }),
});

export const SKILL_TREE_BRANCHES = Object.freeze([
  Object.freeze({
    id: 'curator',
    nameKo: '큐레이터',
    nameEn: 'Curator',
    subtitleKo: '스타일링 · 날씨 · AI 코파일럿',
    subtitleEn: 'Styling · Weather · AI Copilot',
    accentDark: '#60A5FA',
    accentLight: '#2563EB',
  }),
  Object.freeze({
    id: 'archivist',
    nameKo: '아키비스트',
    nameEn: 'Archivist',
    subtitleKo: '실물 증명 · 정품 아카이브 · 세트',
    subtitleEn: 'Live Proof · Authenticity · Sets',
    accentDark: '#D8B27A',
    accentLight: '#9A723A',
  }),
  Object.freeze({
    id: 'economist',
    nameKo: '이코노미스트',
    nameEn: 'Economist',
    subtitleKo: '착용 단가 · 소비 방어 · 케어',
    subtitleEn: 'Cost-Per-Wear · Impulse Shield · Care',
    accentDark: '#4ADE80',
    accentLight: '#15803D',
  }),
]);

export const SKILL_TREE_NODES = Object.freeze([
  // Branch 1: Curator
  Object.freeze({
    id: 'curator_palette_eye',
    branch: 'curator',
    tier: 1,
    minLevel: 1,
    requires: null,
    perkKey: 'paletteEye',
    phaseStatus: 'live',
    nameKo: '색채 감각',
    nameEn: 'Palette Eye',
    descKo: '컬러 감각을 나타내는 배지예요. 추가 보너스는 없어요.',
    descEn: 'A badge for your wardrobe style profile. It grants no bonus.',
  }),
  Object.freeze({
    id: 'curator_weather_oracle',
    branch: 'curator',
    tier: 2,
    minLevel: 3,
    requires: 'curator_palette_eye',
    perkKey: 'weatherOracle',
    phaseStatus: 'live',
    nameKo: '날씨 예지',
    nameEn: 'Weather Oracle',
    descKo: '날씨 코디 감각을 나타내는 배지예요. 추가 보너스는 없어요.',
    descEn: 'A badge for your wardrobe style profile. It grants no bonus.',
  }),
  Object.freeze({
    id: 'curator_ai_synergy',
    branch: 'curator',
    tier: 3,
    minLevel: 6,
    requires: 'curator_weather_oracle',
    perkKey: 'aiSynergy',
    phaseStatus: 'live',
    nameKo: 'AI 코파일럿 공명',
    nameEn: 'AI Copilot Synergy',
    descKo: 'Always-On 옷장 AI 월간 보너스 크레딧 20개를 더해요.',
    descEn: 'Adds +20 monthly bonus Managed AI credits for Always-On Closet AI.',
  }),
  Object.freeze({
    id: 'curator_runway_muse',
    branch: 'curator',
    tier: 4,
    minLevel: 10,
    requires: 'curator_ai_synergy',
    perkKey: 'runwayMuse',
    phaseStatus: 'live',
    nameKo: '런웨이 뮤즈',
    nameEn: 'Runway Muse',
    descKo: '큐레이터 단계를 나타내는 칭호 배지예요. 추가 보너스는 없어요.',
    descEn: 'A badge marking this Curator tier. It grants no bonus.',
  }),

  // Branch 2: Archivist
  Object.freeze({
    id: 'archivist_tactile_proof',
    branch: 'archivist',
    tier: 1,
    minLevel: 1,
    requires: null,
    perkKey: 'tactileProof',
    phaseStatus: 'live',
    nameKo: '실물의 눈',
    nameEn: 'Tactile Proof',
    descKo: '라이브 카메라로 실물 인증을 하면 경험치를 25% 더 받아요.',
    descEn: 'Grants +25% XP when you complete live physical verification.',
  }),
  Object.freeze({
    id: 'archivist_set_resonance',
    branch: 'archivist',
    tier: 2,
    minLevel: 4,
    requires: 'archivist_tactile_proof',
    perkKey: 'setResonance',
    phaseStatus: 'live',
    nameKo: '세트 공명',
    nameEn: 'Set Resonance',
    descKo: '브랜드가 있는 정품 옷은, 같은 무드의 정품 옷이 그 옷을 포함해 모두 3벌 이상이면 세트 등급으로 묶여요. 더 높은 등급(Unique, Crafted)이면 그 등급을 유지해요.',
    descEn: 'An authenticated piece with a brand gets the Set grade when you have at least 3 authenticated pieces in the same mood, counting that piece. A higher grade (Unique or Crafted) stays as it is.',
  }),
  Object.freeze({
    id: 'archivist_master_appraiser',
    branch: 'archivist',
    tier: 3,
    minLevel: 8,
    requires: 'archivist_set_resonance',
    perkKey: 'masterAppraiser',
    phaseStatus: 'live',
    nameKo: '감정사의 안목',
    nameEn: 'Master Appraiser',
    descKo: '정가품 검사 Express 요금을 20% 할인받아요.',
    descEn: 'Gives 20% off Express authenticity checks.',
  }),
  Object.freeze({
    id: 'archivist_runeword_forging',
    branch: 'archivist',
    tier: 4,
    minLevel: 12,
    requires: 'archivist_master_appraiser',
    perkKey: 'runewordForging',
    phaseStatus: 'live',
    nameKo: '룬워드 각인',
    nameEn: 'Runeword Forging',
    descKo: '정품 인증, 공식 실측, 20회 이상 착용 또는 365일 이상 보유 조건을 모두 채운 옷이 Crafted 등급으로 올라가요. 각인은 정품 인증과 이 스킬만 있으면 남길 수 있어요.',
    descEn: 'Promotes a piece to Crafted when it is authenticated, officially measured, and worn 20 times or owned for 365 days. Saving a custom inscription requires only authentication and this skill.',
  }),

  // Branch 3: Economist
  Object.freeze({
    id: 'economist_cpw_insight',
    branch: 'economist',
    tier: 1,
    minLevel: 1,
    requires: null,
    perkKey: 'cpwInsight',
    phaseStatus: 'live',
    nameKo: '착용 단가 통찰',
    nameEn: 'CPW Insight',
    descKo: '옷장 관리 습관을 나타내는 배지예요. 추가 보너스는 없어요.',
    descEn: 'A badge for your wardrobe tracking profile. It grants no bonus.',
  }),
  Object.freeze({
    id: 'economist_impulse_shield',
    branch: 'economist',
    tier: 2,
    minLevel: 3,
    requires: 'economist_cpw_insight',
    perkKey: 'impulseShield',
    phaseStatus: 'live',
    nameKo: '충동구매 방패',
    nameEn: 'Impulse Shield',
    descKo: '이코노미스트 2단계 배지예요. 추가 보너스는 없어요.',
    descEn: 'A badge for Economist tier 2. It grants no bonus.',
  }),
  Object.freeze({
    id: 'economist_fabric_alchemist',
    branch: 'economist',
    tier: 3,
    minLevel: 7,
    requires: 'economist_impulse_shield',
    perkKey: 'fabricAlchemist',
    phaseStatus: 'live',
    nameKo: '소재 연금술사',
    nameEn: 'Fabric Alchemist',
    descKo: '옷을 아껴 관리하는 배지예요. 추가 보너스는 없어요.',
    descEn: 'A badge for garment care habits. It grants no bonus.',
  }),
  Object.freeze({
    id: 'economist_vault_patron',
    branch: 'economist',
    tier: 4,
    minLevel: 11,
    requires: 'economist_fabric_alchemist',
    perkKey: 'vaultPatron',
    phaseStatus: 'live',
    nameKo: '볼트 패트론',
    nameEn: 'Vault Patron',
    descKo: '이코노미스트 단계를 나타내는 칭호 배지예요. 추가 보너스는 없어요.',
    descEn: 'A badge marking this Economist tier. It grants no bonus.',
  }),
]);

export const SKILL_NODE_BY_ID = Object.freeze(
  Object.fromEntries(SKILL_TREE_NODES.map((node) => [node.id, node]))
);

/**
 * Cumulative total XP required to reach `level` (Lv.1 = 0 XP, Lv.2 = 100 XP, Lv.3 = 270 XP...).
 * @param {number} level
 * @returns {number}
 */
export function xpRequiredForLevel(level) {
  const lv = Math.max(1, Math.min(MAX_PROGRESSION_LEVEL, Math.floor(Number(level) || 1)));
  if (lv <= 1) return 0;
  const n = lv - 1;
  return Math.round(100 * n + 35 * n * (n - 1));
}

/**
 * Resolve current level, progress toward next level, and total earned skill points from total XP.
 * @param {number} rawTotalXp
 */
export function computeLevelFromXp(rawTotalXp) {
  const totalXp = Math.max(0, Math.floor(Number(rawTotalXp) || 0));
  let level = 1;
  while (level < MAX_PROGRESSION_LEVEL && totalXp >= xpRequiredForLevel(level + 1)) {
    level += 1;
  }
  const currentLevelXp = xpRequiredForLevel(level);
  const isMaxLevel = level >= MAX_PROGRESSION_LEVEL;
  const nextLevelXp = isMaxLevel ? currentLevelXp : xpRequiredForLevel(level + 1);
  const xpIntoLevel = Math.max(0, totalXp - currentLevelXp);
  const xpSpan = Math.max(1, nextLevelXp - currentLevelXp);
  const progressPct = isMaxLevel ? 100 : Math.min(100, Math.round((xpIntoLevel / xpSpan) * 100));
  // Lv.1 starts with 1 starter skill point + 1 SP per level up (Lv.2 -> 2 SP, etc.)
  const totalSkillPoints = level;

  return {
    level,
    totalXp,
    currentLevelXp,
    nextLevelXp,
    xpIntoLevel,
    xpNeededForNext: isMaxLevel ? 0 : Math.max(0, nextLevelXp - totalXp),
    progressPct,
    totalSkillPoints,
    isMaxLevel,
  };
}

/**
 * Return unlocked titles for a given level.
 * @param {number} level
 */
export function getUnlockedTitlesForLevel(level) {
  const lv = Math.max(1, Math.floor(Number(level) || 1));
  return ATELIER_TITLES.filter((t) => lv >= t.minLevel);
}

/**
 * Resolve active title safely (falls back to highest unlocked title if unset/invalid).
 * @param {number} level
 * @param {string | null | undefined} preferredTitleId
 */
export function resolveActiveAtelierTitle(level, preferredTitleId) {
  const unlocked = getUnlockedTitlesForLevel(level);
  const cleanId = String(preferredTitleId || '').trim();
  const matched = unlocked.find((t) => t.id === cleanId);
  return matched || unlocked[unlocked.length - 1] || ATELIER_TITLES[0];
}

/**
 * Validate whether a user can allocate 1 skill point into `skillId`.
 * @param {{
 *   level: number;
 *   totalSkillPoints: number;
 *   allocations: Record<string, number>;
 *   skillId: string;
 * }} params
 */
export function canAllocateSkill({ level, totalSkillPoints, allocations = {}, skillId }) {
  const node = SKILL_NODE_BY_ID[String(skillId || '').trim()];
  if (!node) {
    return { ok: false, code: 'UNKNOWN_SKILL', reasonKo: '존재하지 않는 스킬입니다.' };
  }
  if (Number(allocations[node.id] || 0) >= 1) {
    return { ok: false, code: 'ALREADY_UNLOCKED', reasonKo: '이미 해금한 스킬입니다.' };
  }
  const spent = Object.values(allocations).reduce((acc, v) => acc + (Number(v) > 0 ? 1 : 0), 0);
  if (spent >= Number(totalSkillPoints || 0)) {
    return { ok: false, code: 'NO_SKILL_POINTS', reasonKo: '사용 가능한 스킬 포인트가 부족합니다.' };
  }
  if (Number(level || 1) < node.minLevel) {
    return {
      ok: false,
      code: 'LEVEL_TOO_LOW',
      reasonKo: `Lv.${node.minLevel} 달성 후 해금할 수 있습니다.`,
    };
  }
  if (node.requires && Number(allocations[node.requires] || 0) < 1) {
    const reqNode = SKILL_NODE_BY_ID[node.requires];
    return {
      ok: false,
      code: 'PREREQUISITE_MISSING',
      reasonKo: `선행 스킬(${reqNode?.nameKo || node.requires})을 먼저 해금해 주세요.`,
    };
  }
  return { ok: true, code: null, node };
}

/**
 * Derive active gameplay/UI perks from allocated skill map.
 * @param {Record<string, number>} allocations
 */
export function computeActiveSkillPerks(allocations = {}) {
  const unlocked = (id) => Number(allocations?.[id] || 0) >= 1;
  return {
    paletteEye: unlocked('curator_palette_eye'),
    weatherOracle: unlocked('curator_weather_oracle'),
    aiSynergy: unlocked('curator_ai_synergy'),
    bonusMonthlyAiCredits: unlocked('curator_ai_synergy') ? 20 : 0,
    runwayMuse: unlocked('curator_runway_muse'),
    tactileProof: unlocked('archivist_tactile_proof'),
    possessionXpMultiplier: unlocked('archivist_tactile_proof') ? 1.25 : 1.0,
    setResonance: unlocked('archivist_set_resonance'),
    masterAppraiser: unlocked('archivist_master_appraiser'),
    runewordForging: unlocked('archivist_runeword_forging'),
    cpwInsight: unlocked('economist_cpw_insight'),
    impulseShield: unlocked('economist_impulse_shield'),
    impulseRewardMultiplier: unlocked('economist_impulse_shield') ? 2 : 1,
    fabricAlchemist: unlocked('economist_fabric_alchemist'),
    vaultPatron: unlocked('economist_vault_patron'),
  };
}

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  ATTENDANCE_DAILY_REWARD_I,
  ATTENDANCE_STREAK_30_BONUS_I,
  ATTENDANCE_STREAK_7_BONUS_I,
  DEFAULT_LIGHTING_INTENSITY,
  DEFAULT_NAV_OPACITY,
  DEFAULT_STAGE_BACKGROUND_ID,
  DEMO_CYBERPUNK_LIGHTING_INTENSITY,
  DUPLICATE_REFUND_I,
  ECONOMY_STORAGE_KEY,
  STAGE_BACKGROUNDS,
  STORE_DRAW_COST_I,
  STORE_MULTI_DRAW_COST_I,
  STORE_MULTI_DRAW_COUNT,
  SYNTHESIS_STACK_REQUIRED,
  TIER_DROP_RATES,
  claimDailyAttendance,
  clampNavOpacity,
  consumeGuaranteedPrism,
  createInitialEconomyState,
  getBaseStageTier,
  getEconomyStorageKeyForOwner,
  getEligibleGachaPool,
  getStageTierRank,
  hasFreeDailyDrawRemaining,
  hasOwnedStoredEconomyState,
  isPlusStageTier,
  isPlusTierEligibleForDraw,
  loadStoredEconomyState,
  normalizeEconomyState,
  pickWeightedStageBackground,
  resolveSynthesisPrismTier,
  rollBackgroundGacha,
  rollBackgroundGachaMulti,
  saveStoredEconomyState,
  shiftDateKeyDays,
  tierToCssSlug,
} from '../../src/utils/stageBackgroundCatalog.ts';
import {
  DEVICE_LEGACY_ADOPTED_OWNER_STORAGE_KEY,
  DEVICE_OWNER_STORAGE_KEY,
  GUEST_DEVICE_OWNER_ID,
  getCurrentDeviceMemberId,
  setCurrentDeviceMemberId,
} from '../../src/services/deviceOwner.ts';
import {
  applyDemoStageBackgroundEquip,
  applyDemoStageLightingPatch,
  computeShowFreeDrawBubble,
  didStageBackgroundEquipChange,
  executeMemberEconomyTx,
  formatEconomyTxErrorMessage,
  formatStageEquippedToast,
  hydrateMemberEconomyFromCloud,
  isMemberEconomySyncEligible,
  resolveInitialStudioEconomyState,
  resolveStudioDefaultLightingIntensity,
  toStoreSingleDrawResult,
} from '../../src/components/studio/useStudioStageEconomy.ts';

describe('Stage Background Catalog, Gacha & Attendance Economy', () => {
  it('assigns + tiers (S+, A+, B+) to all roofless outdoor backgrounds and base tiers to indoor ones summing to 100% family weight', () => {
    assert.equal(STAGE_BACKGROUNDS.length, 18);

    const byExactTier: Record<string, number> = {
      'S+': 0,
      S: 0,
      'A+': 0,
      A: 0,
      'B+': 0,
      B: 0,
      C: 0,
    };
    const weightByBaseTier = { S: 0, A: 0, B: 0, C: 0 };
    let totalWeight = 0;

    for (const bg of STAGE_BACKGROUNDS) {
      byExactTier[bg.tier] += 1;
      const base = getBaseStageTier(bg.tier);
      weightByBaseTier[base] += bg.weight;
      totalWeight += bg.weight;

      if (bg.isOutdoor) {
        assert.equal(
          isPlusStageTier(bg.tier),
          true,
          `Expected roofless outdoor background ${bg.id} to have + tier, got ${bg.tier}`
        );
      } else {
        assert.equal(
          isPlusStageTier(bg.tier),
          false,
          `Expected roofed indoor background ${bg.id} to have base tier, got ${bg.tier}`
        );
      }
    }

    assert.equal(byExactTier['S+'], 2);
    assert.equal(byExactTier.S, 2);
    assert.equal(byExactTier['A+'], 3);
    assert.equal(byExactTier.A, 2);
    assert.equal(byExactTier['B+'], 3);
    assert.equal(byExactTier.B, 2);
    assert.equal(byExactTier.C, 4);
    assert.equal(totalWeight, 100);
    assert.equal(weightByBaseTier.S, TIER_DROP_RATES.S);
    assert.equal(weightByBaseTier.A, TIER_DROP_RATES.A);
    assert.equal(weightByBaseTier.B, TIER_DROP_RATES.B);
    assert.equal(weightByBaseTier.C, TIER_DROP_RATES.C);

    assert.equal(tierToCssSlug('B+'), 'b-plus');
    assert.equal(tierToCssSlug('A+'), 'a-plus');
    assert.equal(tierToCssSlug('S+'), 's-plus');
    assert.equal(tierToCssSlug('B'), 'b');

    const outdoorIds = STAGE_BACKGROUNDS.filter((b) => b.isOutdoor).map((b) => b.id).sort();
    const indoorIds = STAGE_BACKGROUNDS.filter((b) => !b.isOutdoor).map((b) => b.id);
    assert.deepEqual(outdoorIds, [
      'a_cyber_neon_alley',
      'a_hannam_terrace_outdoor',
      'a_sunset_rooftop',
      'b_brick_courtyard',
      'b_seoul_plaza_outdoor',
      'b_stone_courtyard_outdoor',
      's_cyber_megacity_plaza',
      's_palais_royal_outdoor',
    ]);
    assert.equal(indoorIds.length, 10);
    assert.equal(indoorIds.includes('a_hannam_flagship'), true);
    assert.equal(indoorIds.includes('a_cyber_arcade_lounge'), true);
    assert.equal(indoorIds.includes('s_cyber_neon_atelier'), true);
    assert.equal(indoorIds.includes('c_atelier_plaster'), true);

    const init = createInitialEconomyState();
    assert.equal(init.equippedBackgroundId, DEFAULT_STAGE_BACKGROUND_ID);
    assert.deepEqual(init.unlockedIds, [DEFAULT_STAGE_BACKGROUND_ID]);
    assert.deepEqual(init.ownedCounts, { [DEFAULT_STAGE_BACKGROUND_ID]: 1 });
    assert.deepEqual(init.guaranteedPrisms, { B: 0, A: 0, S: 0 });
    const defaultBg = STAGE_BACKGROUNDS.find((b) => b.id === DEFAULT_STAGE_BACKGROUND_ID);
    assert.equal(defaultBg?.tier, 'C');
    assert.equal(defaultBg?.isDefaultUnlocked, true);
    assert.equal(defaultBg?.isOutdoor, false);
  });

  it('gates B+, A+, and S+ gacha drops until all base backgrounds of the same letter are collected', () => {
    const init = createInitialEconomyState();
    assert.equal(isPlusTierEligibleForDraw('B+', init.unlockedIds), false);
    assert.equal(isPlusTierEligibleForDraw('A+', init.unlockedIds), false);
    assert.equal(isPlusTierEligibleForDraw('S+', init.unlockedIds), false);

    // Before collecting base tiers, eligible gacha pool contains ZERO + tier backgrounds
    const initialPool = getEligibleGachaPool(init.unlockedIds);
    assert.equal(initialPool.some((bg) => isPlusStageTier(bg.tier)), false);
    for (let i = 0; i < 100; i += 1) {
      const picked = pickWeightedStageBackground(() => i / 100, init.unlockedIds);
      assert.equal(isPlusStageTier(picked.tier), false);
    }

    // Unlocking only 1 of the 2 base B backgrounds STILL keeps B+ locked
    const oneBaseB = ['c_atelier_plaster', 'b_seoul_cafe_terrace'];
    assert.equal(isPlusTierEligibleForDraw('B+', oneBaseB), false);
    for (let r = 20; r < 55; r += 1) {
      const pickedB = pickWeightedStageBackground(() => r / 100, oneBaseB);
      assert.equal(pickedB.tier, 'B');
    }

    // Unlocking ALL base B backgrounds ('b_seoul_cafe_terrace' + 'b_minimal_loft_window') unlocks B+ in gacha!
    const allBaseB = ['c_atelier_plaster', 'b_seoul_cafe_terrace', 'b_minimal_loft_window'];
    assert.equal(isPlusTierEligibleForDraw('B+', allBaseB), true);
    assert.equal(isPlusTierEligibleForDraw('A+', allBaseB), false);
    assert.equal(isPlusTierEligibleForDraw('S+', allBaseB), false);

    const pickedBPlus = pickWeightedStageBackground(() => 0.48, allBaseB);
    assert.equal(pickedBPlus.tier, 'B+');
    assert.equal(pickedBPlus.isOutdoor, true);

    const bPlusGacha = rollBackgroundGacha(
      { ...init, unlockedIds: allBaseB },
      '2026-11-18',
      () => 0.48
    );
    assert.equal(bPlusGacha.ok, true);
    assert.equal(bPlusGacha.background.tier, 'B+');
    assert.equal(bPlusGacha.isNewUnlock, true);

    // Unlocking only 1 base A keeps A+ locked; unlocking ALL base A unlocks A+
    const oneBaseA = [...allBaseB, 'a_hannam_flagship'];
    assert.equal(isPlusTierEligibleForDraw('A+', oneBaseA), false);
    const withBaseA = [...oneBaseA, 'a_cyber_arcade_lounge'];
    assert.equal(isPlusTierEligibleForDraw('A+', withBaseA), true);
    assert.equal(pickWeightedStageBackground(() => 0.16, withBaseA).tier, 'A+');

    // Unlocking only 1 base S keeps S+ locked; unlocking ALL base S unlocks S+
    const oneBaseS = [...withBaseA, 's_grand_paris_atelier'];
    assert.equal(isPlusTierEligibleForDraw('S+', oneBaseS), false);
    const withBaseS = [...oneBaseS, 's_cyber_neon_atelier'];
    assert.equal(isPlusTierEligibleForDraw('S+', withBaseS), true);
    assert.equal(pickWeightedStageBackground(() => 0.025, withBaseS).tier, 'S+');
  });

  it('abolishes duplicate coin refunds (refundI === 0), preserves equipped background until user confirms, and stacks ownedCounts', () => {
    const today = '2026-11-17';
    const s0 = createInitialEconomyState();
    assert.equal(DUPLICATE_REFUND_I, 0);
    assert.equal(SYNTHESIS_STACK_REQUIRED, 10);
    assert.equal(hasFreeDailyDrawRemaining(s0, today), true);

    // 1) Free daily draw hits base S-tier at rng=0.01 without forcibly overriding equippedBackgroundId
    const freeRes = rollBackgroundGacha(s0, today, () => 0.01);
    assert.equal(freeRes.ok, true);
    assert.equal(freeRes.usedFreeDraw, true);
    assert.equal(freeRes.costI, 0);
    assert.equal(freeRes.refundI, 0);
    assert.equal(freeRes.background.tier, 'S');
    assert.equal(freeRes.isNewUnlock, true);
    assert.equal(freeRes.previousStackCount, 0);
    assert.equal(freeRes.newStackCount, 1);
    assert.equal(freeRes.craftedPrismTier, null);
    assert.equal(freeRes.usedPrismTier, null);
    assert.equal(freeRes.nextState.equippedBackgroundId, DEFAULT_STAGE_BACKGROUND_ID);
    assert.equal(freeRes.nextState.ownedCounts[freeRes.background.id], 1);
    assert.equal(hasFreeDailyDrawRemaining(freeRes.nextState, today), false);

    // 2) Second draw on same day with 0 i fails cleanly
    const blocked = rollBackgroundGacha(freeRes.nextState, today, () => 0.5);
    assert.equal(blocked.ok, false);
    assert.equal(blocked.reason, 'insufficient_i');

    // 3) Paid draw hitting an already unlocked C-tier default yields 0 i refund and increments stack 1 -> 2
    const funded = { ...freeRes.nextState, iBalance: STORE_DRAW_COST_I };
    const pickedDefault = pickWeightedStageBackground(() => 0.56, funded.unlockedIds);
    assert.equal(pickedDefault.id, DEFAULT_STAGE_BACKGROUND_ID);

    const dupRes = rollBackgroundGacha(funded, today, () => 0.56);
    assert.equal(dupRes.ok, true);
    assert.equal(dupRes.usedFreeDraw, false);
    assert.equal(dupRes.costI, STORE_DRAW_COST_I);
    assert.equal(dupRes.isNewUnlock, false);
    assert.equal(dupRes.refundI, 0);
    assert.equal(dupRes.nextState.iBalance, 0);
    assert.equal(dupRes.previousStackCount, 1);
    assert.equal(dupRes.newStackCount, 2);
    assert.equal(dupRes.nextState.ownedCounts[DEFAULT_STAGE_BACKGROUND_ID], 2);
  });

  it('converts 10 identical stacks into +1 guaranteed higher base-tier prism (C->B, B/B+->A, A/A+->S, S/S+->S) while preserving permanent unlocks & equipped state', () => {
    assert.equal(resolveSynthesisPrismTier('C'), 'B');
    assert.equal(resolveSynthesisPrismTier('B'), 'A');
    assert.equal(resolveSynthesisPrismTier('B+'), 'A');
    assert.equal(resolveSynthesisPrismTier('A'), 'S');
    assert.equal(resolveSynthesisPrismTier('A+'), 'S');
    assert.equal(resolveSynthesisPrismTier('S'), 'S');
    assert.equal(resolveSynthesisPrismTier('S+'), 'S');

    // 1) Lossless legacy migration: when raw.ownedCounts is missing, every unlockedId starts at 1
    const legacyMigrated = normalizeEconomyState({
      iBalance: 20,
      unlockedIds: ['c_atelier_plaster', 'b_seoul_cafe_terrace'],
      equippedBackgroundId: 'b_seoul_cafe_terrace',
    });
    assert.equal(legacyMigrated.ownedCounts['c_atelier_plaster'], 1);
    assert.equal(legacyMigrated.ownedCounts['b_seoul_cafe_terrace'], 1);
    assert.deepEqual(legacyMigrated.guaranteedPrisms, { B: 0, A: 0, S: 0 });

    // 2) Explicit post-synthesis 0 stack is preserved (NOT overwritten back to 1)
    const zeroStackState = normalizeEconomyState({
      unlockedIds: ['c_atelier_plaster'],
      ownedCounts: { c_atelier_plaster: 0 },
      guaranteedPrisms: { B: 1, A: 0, S: 0 },
      equippedBackgroundId: 'c_atelier_plaster',
    });
    assert.equal(zeroStackState.ownedCounts['c_atelier_plaster'], 0);
    assert.equal(zeroStackState.unlockedIds.includes('c_atelier_plaster'), true);
    assert.equal(zeroStackState.equippedBackgroundId, 'c_atelier_plaster');

    // 3) Reaching 10 stacks via draw on C, B, B+, A, A+, S, S+ converts -10 -> +1 target prism and preserves permanent equip
    const allIds = STAGE_BACKGROUNDS.map((b) => b.id);
    const cases: Array<{
      bgId: string;
      rngValue: number;
      expectedPrism: 'B' | 'A' | 'S';
    }> = [
      { bgId: 'c_atelier_plaster', rngValue: 0.56, expectedPrism: 'B' },
      { bgId: 'b_seoul_cafe_terrace', rngValue: 0.21, expectedPrism: 'A' },
      { bgId: 'b_brick_courtyard', rngValue: 0.30, expectedPrism: 'A' },
      { bgId: 'a_hannam_flagship', rngValue: 0.04, expectedPrism: 'S' },
      { bgId: 'a_sunset_rooftop', rngValue: 0.12, expectedPrism: 'S' },
      { bgId: 's_grand_paris_atelier', rngValue: 0.002, expectedPrism: 'S' },
      { bgId: 's_palais_royal_outdoor', rngValue: 0.022, expectedPrism: 'S' },
    ];

    for (const tc of cases) {
      const pickedCheck = pickWeightedStageBackground(() => tc.rngValue, allIds);
      assert.equal(pickedCheck.id, tc.bgId, `Expected deterministic rng ${tc.rngValue} to pick ${tc.bgId}`);

      const preState = normalizeEconomyState({
        iBalance: 50,
        unlockedIds: allIds,
        ownedCounts: { [tc.bgId]: 9 },
        guaranteedPrisms: { B: 0, A: 0, S: 0 },
        equippedBackgroundId: tc.bgId,
        lastFreeDrawDate: '2026-11-20',
      });
      const res = rollBackgroundGacha(preState, '2026-11-20', () => tc.rngValue);
      assert.equal(res.ok, true);
      assert.equal(res.background.id, tc.bgId);
      assert.equal(res.previousStackCount, 9);
      assert.equal(res.newStackCount, 0);
      assert.equal(res.craftedPrismTier, tc.expectedPrism);
      assert.equal(res.nextState.ownedCounts[tc.bgId], 0);
      assert.equal(res.nextState.guaranteedPrisms[tc.expectedPrism], 1);
      // Permanent equip & unlock preserved even when stack drops to 0
      assert.equal(res.nextState.unlockedIds.includes(tc.bgId), true);
      assert.equal(res.nextState.equippedBackgroundId, tc.bgId);
    }

    // 4) Overflow settlement inside normalizeEconomyState (>= 10 from cloud merge)
    const overflow = normalizeEconomyState({
      unlockedIds: ['c_atelier_plaster', 'a_cyber_neon_alley'],
      ownedCounts: { c_atelier_plaster: 23, a_cyber_neon_alley: 12 },
      guaranteedPrisms: { B: 1, A: 0, S: 0 },
    });
    assert.equal(overflow.ownedCounts['c_atelier_plaster'], 3);
    assert.equal(overflow.guaranteedPrisms.B, 3);
    assert.equal(overflow.ownedCounts['a_cyber_neon_alley'], 2);
    assert.equal(overflow.guaranteedPrisms.S, 1);
  });

  it('consumeGuaranteedPrism strictly excludes + tiers (0% B+/A+/S+) and prioritizes unowned base S backgrounds', () => {
    const allIds = STAGE_BACKGROUNDS.map((b) => b.id);
    // Insufficient prism fails cleanly
    const emptyState = createInitialEconomyState();
    const failRes = consumeGuaranteedPrism(emptyState, 'B', () => 0.5);
    assert.equal(failRes.ok, false);
    assert.equal(failRes.reason, 'insufficient_prism');

    // Even when ALL + tiers are unlocked in gacha, guaranteed prisms NEVER drop B+, A+, or S+
    const fundedPrisms = normalizeEconomyState({
      iBalance: 30,
      unlockedIds: allIds,
      ownedCounts: { c_atelier_plaster: 1 },
      guaranteedPrisms: { B: 50, A: 50, S: 50 },
    });

    for (const tier of ['B', 'A', 'S'] as const) {
      let state = fundedPrisms;
      const seenIds = new Set<string>();
      for (let i = 0; i < 40; i += 1) {
        const res = consumeGuaranteedPrism(state, tier, () => i / 40);
        assert.equal(res.ok, true);
        assert.equal(res.costI, 0);
        assert.equal(res.refundI, 0);
        assert.equal(res.usedPrismTier, tier);
        assert.equal(res.background.tier, tier, `Prism ${tier} must strictly drop base ${tier}, got ${res.background.tier}`);
        assert.equal(isPlusStageTier(res.background.tier), false);
        assert.equal(res.nextState.iBalance, 30);
        seenIds.add(res.background.id);
        state = res.nextState;
      }
      assert.equal(seenIds.size, 2, `Expected both base ${tier} items to be reachable via ${tier} prism`);
    }

    // S prism prioritizes unowned base S background when 1 of 2 base S is already unlocked
    const oneSState = normalizeEconomyState({
      unlockedIds: ['c_atelier_plaster', 's_grand_paris_atelier'],
      ownedCounts: { c_atelier_plaster: 1, s_grand_paris_atelier: 1 },
      guaranteedPrisms: { B: 0, A: 0, S: 2 },
    });
    for (const seed of [0.0, 0.25, 0.5, 0.75, 0.99]) {
      const firstS = consumeGuaranteedPrism(oneSState, 'S', () => seed);
      assert.equal(firstS.ok, true);
      assert.equal(firstS.background.id, 's_cyber_neon_atelier');
      assert.equal(firstS.isNewUnlock, true);
      assert.equal(firstS.nextState.guaranteedPrisms.S, 1);
      assert.equal(firstS.nextState.totalDraws, 1);
    }

    // Once both base S are unlocked, S prism draws across both base S (never S+)
    const bothSState = normalizeEconomyState({
      unlockedIds: ['c_atelier_plaster', 's_grand_paris_atelier', 's_cyber_neon_atelier'],
      ownedCounts: { c_atelier_plaster: 1, s_grand_paris_atelier: 1, s_cyber_neon_atelier: 1 },
      guaranteedPrisms: { B: 0, A: 0, S: 5 },
    });
    const pick1 = consumeGuaranteedPrism(bothSState, 'S', () => 0.1);
    const pick2 = consumeGuaranteedPrism(bothSState, 'S', () => 0.9);
    assert.equal(pick1.background.id, 's_grand_paris_atelier');
    assert.equal(pick2.background.id, 's_cyber_neon_atelier');

    // Prism draw hitting a 9/10 stack triggers chain synthesis (B prism -> 10th B -> +1 A prism, S prism -> 10th S -> net S prism preserved)
    const chainBState = normalizeEconomyState({
      unlockedIds: ['c_atelier_plaster', 'b_seoul_cafe_terrace'],
      ownedCounts: { c_atelier_plaster: 1, b_seoul_cafe_terrace: 9 },
      guaranteedPrisms: { B: 1, A: 0, S: 0 },
      equippedBackgroundId: 'b_seoul_cafe_terrace',
    });
    const chainBRes = consumeGuaranteedPrism(chainBState, 'B', () => 0.1);
    assert.equal(chainBRes.ok, true);
    assert.equal(chainBRes.background.id, 'b_seoul_cafe_terrace');
    assert.equal(chainBRes.previousStackCount, 9);
    assert.equal(chainBRes.newStackCount, 0);
    assert.equal(chainBRes.craftedPrismTier, 'A');
    assert.equal(chainBRes.nextState.guaranteedPrisms.B, 0);
    assert.equal(chainBRes.nextState.guaranteedPrisms.A, 1);
    assert.equal(chainBRes.nextState.unlockedIds.includes('b_seoul_cafe_terrace'), true);
    assert.equal(chainBRes.nextState.equippedBackgroundId, 'b_seoul_cafe_terrace');

    const chainSState = normalizeEconomyState({
      unlockedIds: ['c_atelier_plaster', 's_grand_paris_atelier', 's_cyber_neon_atelier'],
      ownedCounts: { c_atelier_plaster: 1, s_grand_paris_atelier: 9, s_cyber_neon_atelier: 1 },
      guaranteedPrisms: { B: 0, A: 0, S: 1 },
    });
    const chainSRes = consumeGuaranteedPrism(chainSState, 'S', () => 0.1);
    assert.equal(chainSRes.ok, true);
    assert.equal(chainSRes.background.id, 's_grand_paris_atelier');
    assert.equal(chainSRes.craftedPrismTier, 'S');
    assert.equal(chainSRes.nextState.ownedCounts.s_grand_paris_atelier, 0);
    assert.equal(chainSRes.nextState.guaranteedPrisms.S, 1);
  });

  it('rollBackgroundGachaMulti charges 90 i for 10 pulls (10% discount), preserves free daily draw & equipped stage, settles mid-batch 10-stack synthesis, and selects highest-tier highlight', () => {
    assert.equal(STORE_MULTI_DRAW_COUNT, 10);
    assert.equal(STORE_MULTI_DRAW_COST_I, 90);

    // Rejects < 90 i cleanly without mutating state
    const lowBalance = normalizeEconomyState({
      iBalance: 89,
      lastFreeDrawDate: null,
      equippedBackgroundId: 'c_atelier_plaster',
    });
    const rejected = rollBackgroundGachaMulti(lowBalance, 10, () => 0.5);
    assert.equal(rejected.ok, false);
    assert.equal(rejected.reason, 'insufficient_i');
    assert.equal(rejected.costI, 90);
    assert.equal(rejected.results.length, 0);
    assert.equal(rejected.highlightOutcome, null);
    assert.equal(rejected.nextState.iBalance, 89);

    // Exactly 90 i succeeds, preserves unclaimed free daily draw, preserves equippedBackgroundId,
    // settles 9->10->0 synthesis mid-batch, and selects the highest rarity roll as highlightOutcome
    const ready = normalizeEconomyState({
      iBalance: 90,
      unlockedIds: ['c_atelier_plaster'],
      ownedCounts: { c_atelier_plaster: 9 },
      guaranteedPrisms: { B: 0, A: 0, S: 0 },
      lastFreeDrawDate: null,
      equippedBackgroundId: 'c_atelier_plaster',
      totalDraws: 5,
    });
    // Sequence: roll 1 hits S (0.01), rolls 2..10 hit C (0.56 -> c_atelier_plaster) -> triggers 9->10->0 synthesis (+1 B prism) & builds stack to 8!
    let idx = 0;
    const seeds = [0.01, 0.56, 0.56, 0.56, 0.56, 0.56, 0.56, 0.56, 0.56, 0.56];
    const multi = rollBackgroundGachaMulti(ready, 10, () => {
      const val = seeds[idx % seeds.length];
      idx += 1;
      return val;
    });

    assert.equal(multi.ok, true);
    assert.equal(multi.count, 10);
    assert.equal(multi.costI, 90);
    assert.equal(multi.results.length, 10);
    assert.equal(multi.nextState.iBalance, 0);
    assert.equal(multi.nextState.totalDraws, 15);
    assert.equal(multi.nextState.lastFreeDrawDate, null);
    assert.equal(multi.nextState.equippedBackgroundId, 'c_atelier_plaster');
    assert.equal(multi.craftedPrismsSummary.B, 1);
    assert.equal(multi.nextState.guaranteedPrisms.B, 1);
    assert.ok(multi.highlightOutcome);
    assert.equal(multi.highlightOutcome.background.tier, 'S');
    for (const r of multi.results) {
      assert.equal(r.refundI, 0);
      assert.ok(
        getStageTierRank(multi.highlightOutcome.background.tier) >=
          getStageTierRank(r.background.tier)
      );
    }
  });

  it('awards +10 i daily attendance, +50 i 7-day consecutive bonus, and +200 i 30-day consecutive bonus', () => {
    let state = createInitialEconomyState();
    let day = '2026-10-01';

    for (let streak = 1; streak <= 30; streak += 1) {
      const res = claimDailyAttendance(state, day);
      assert.equal(res.ok, true);
      assert.equal(res.newStreak, streak);
      assert.equal(res.dailyRewardI, ATTENDANCE_DAILY_REWARD_I);

      if (streak % 7 === 0) {
        assert.equal(res.streak7BonusI, ATTENDANCE_STREAK_7_BONUS_I);
      } else {
        assert.equal(res.streak7BonusI, 0);
      }
      if (streak === 30) {
        assert.equal(res.streak30BonusI, ATTENDANCE_STREAK_30_BONUS_I);
        assert.equal(res.totalAwardedI, ATTENDANCE_DAILY_REWARD_I + ATTENDANCE_STREAK_30_BONUS_I);
      }

      // Same-day duplicate claim is rejected cleanly
      const sameDayRetry = claimDailyAttendance(res.nextState, day);
      assert.equal(sameDayRetry.ok, false);
      assert.equal(sameDayRetry.alreadyClaimed, true);

      state = res.nextState;
      day = shiftDateKeyDays(day, 1);
    }

    // Total over 30 consecutive days:
    // 30*10 (300) + 4*50 (7,14,21,28 = 200) + 200 (day 30) = 700 i
    assert.equal(state.iBalance, 700);
    assert.equal(state.attendanceStreak, 30);

    // Skipping a day resets streak back to 1
    const skippedDay = shiftDateKeyDays(day, 1);
    const resetRes = claimDailyAttendance(state, skippedDay);
    assert.equal(resetRes.ok, true);
    assert.equal(resetRes.newStreak, 1);
  });

  it('defaults bottom navigation bar opacity to 50% (0.5) and clamps custom settings values', () => {
    assert.equal(DEFAULT_NAV_OPACITY, 0.5);
    assert.equal(clampNavOpacity(undefined), 0.5);
    assert.equal(clampNavOpacity(0.5), 0.5);
    assert.equal(clampNavOpacity(0.02), 0.15);
    assert.equal(clampNavOpacity(1.4), 1.0);
  });

  it('supports default todayDateKey argument on hasFreeDailyDrawRemaining(state)', () => {
    const fresh = createInitialEconomyState();
    assert.equal(hasFreeDailyDrawRemaining(fresh), true);
    const drawToday = rollBackgroundGacha(fresh);
    assert.equal(drawToday.ok, true);
    assert.equal(hasFreeDailyDrawRemaining(drawToday.nextState), false);
    const checkInToday = claimDailyAttendance(drawToday.nextState);
    assert.equal(checkInToday.ok, true);
    assert.equal(checkInToday.dailyRewardI, ATTENDANCE_DAILY_REWARD_I);
  });
});

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

describe('useStudioStageEconomy hook helpers & OutfitStudioView wiring (Step 5-1)', () => {
  it('resolves initial demo cyberpunk vs stored economy state and default lighting intensity', () => {
    const base = createInitialEconomyState();
    const demoState = resolveInitialStudioEconomyState(true, base);
    assert.equal(demoState.equippedBackgroundId, 's_cyber_megacity_plaza');
    assert.ok(demoState.unlockedIds.includes('s_cyber_megacity_plaza'));
    assert.equal(demoState.lightingIntensity, DEMO_CYBERPUNK_LIGHTING_INTENSITY);
    assert.equal(base.equippedBackgroundId, DEFAULT_STAGE_BACKGROUND_ID);

    const normalState = resolveInitialStudioEconomyState(false, base);
    assert.equal(normalState, base);
    assert.equal(resolveStudioDefaultLightingIntensity(true), DEMO_CYBERPUNK_LIGHTING_INTENSITY);
    assert.equal(resolveStudioDefaultLightingIntensity(false), DEFAULT_LIGHTING_INTENSITY);
  });

  it('enforces member-only cloud sync eligibility for /user/economy', () => {
    assert.equal(isMemberEconomySyncEligible(null, false), false);
    assert.equal(isMemberEconomySyncEligible(undefined, false), false);
    assert.equal(isMemberEconomySyncEligible({ id: 0 }, false), false);
    assert.equal(isMemberEconomySyncEligible({ id: 7, isSampleDemo: true }, false), false);
    assert.equal(isMemberEconomySyncEligible({ id: 42, isSampleDemo: false }, true), false);
    assert.equal(isMemberEconomySyncEligible({ id: 42, isSampleDemo: false }, false), true);
    assert.equal(isMemberEconomySyncEligible({ id: '99' }, false), true);
  });

  it('suppresses free daily draw bubble during onboarding or when no garments/draw remain', () => {
    assert.equal(
      computeShowFreeDrawBubble({
        freeDailyDrawAvailable: true,
        hasGarments: true,
        onboardingStatus: 'not_started',
      }),
      false
    );
    assert.equal(
      computeShowFreeDrawBubble({
        freeDailyDrawAvailable: true,
        hasGarments: true,
        onboardingStatus: 'in_progress',
      }),
      false
    );
    assert.equal(
      computeShowFreeDrawBubble({
        freeDailyDrawAvailable: true,
        hasGarments: true,
        onboardingStatus: 'deferred',
      }),
      false
    );
    assert.equal(
      computeShowFreeDrawBubble({
        freeDailyDrawAvailable: true,
        hasGarments: false,
        onboardingStatus: 'completed',
      }),
      false
    );
    assert.equal(
      computeShowFreeDrawBubble({
        freeDailyDrawAvailable: false,
        hasGarments: true,
        onboardingStatus: 'completed',
      }),
      false
    );
    assert.equal(
      computeShowFreeDrawBubble({
        freeDailyDrawAvailable: true,
        hasGarments: true,
        onboardingStatus: 'completed',
      }),
      true
    );
    assert.equal(
      computeShowFreeDrawBubble({
        freeDailyDrawAvailable: true,
        hasGarments: true,
        onboardingStatus: undefined,
      }),
      true
    );
  });

  it('immutably updates demo showcase equip & lighting without mutating input state', () => {
    const demoState = resolveInitialStudioEconomyState(true, createInitialEconomyState());
    const equipped = applyDemoStageBackgroundEquip(demoState, 'c_atelier_plaster');
    assert.notEqual(equipped, demoState);
    assert.equal(equipped.equippedBackgroundId, 'c_atelier_plaster');
    assert.equal(demoState.equippedBackgroundId, 's_cyber_megacity_plaza');

    const lockedAttempt = applyDemoStageBackgroundEquip(demoState, 's_paris_haussmann_salon');
    assert.equal(lockedAttempt, demoState);
    assert.equal(lockedAttempt.equippedBackgroundId, 's_cyber_megacity_plaza');

    const lit = applyDemoStageLightingPatch(demoState, {
      lightingPreset: 'moonlight',
      lightingIntensity: 72,
    });
    assert.notEqual(lit, demoState);
    assert.equal(lit.lightingPreset, 'moonlight');
    assert.equal(lit.lightingIntensity, 72);
    assert.equal(demoState.lightingIntensity, DEMO_CYBERPUNK_LIGHTING_INTENSITY);

    const partialLit = applyDemoStageLightingPatch(lit, { lightingPreset: 'daylight' });
    assert.equal(partialLit.lightingPreset, 'daylight');
    assert.equal(partialLit.lightingIntensity, 72);
  });

  it('maps single draw outcomes to StoreModal format and formats bilingual equipped toast copy', () => {
    const fresh = createInitialEconomyState();
    const firstRoll = rollBackgroundGacha(fresh, '2026-12-13', () => 0.01);
    const firstMapped = toStoreSingleDrawResult(firstRoll);
    assert.equal(firstMapped.drawnItem, firstRoll.background);
    assert.equal(firstMapped.isDuplicate, !firstRoll.isNewUnlock);

    const ownedState = normalizeEconomyState({
      ...fresh,
      iBalance: 50,
      lastFreeDrawDate: '2026-12-13',
      unlockedIds: [DEFAULT_STAGE_BACKGROUND_ID, 'c_atelier_plaster'],
    });
    const dupRoll = rollBackgroundGacha(ownedState, '2026-12-13', () => 0.56);
    const dupMapped = toStoreSingleDrawResult(dupRoll);
    assert.equal(dupRoll.isNewUnlock, false);
    assert.equal(dupMapped.isDuplicate, true);
    assert.equal(dupMapped.drawnItem.id, dupRoll.background.id);

    const koToast = formatStageEquippedToast('s_cyber_megacity_plaza', 'ko');
    const enToast = formatStageEquippedToast('s_cyber_megacity_plaza', 'en');
    assert.match(koToast, /S\+등급/);
    assert.match(koToast, /배경 적용됨/);
    assert.match(enToast, /^Equipped S\+ · /);
  });

  it('wires useStudioStageEconomy cleanly into OutfitStudioView with permission gates intact', () => {
    const hookSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/studio/useStudioStageEconomy.ts'),
      'utf8'
    );
    const studioSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/OutfitStudioView.jsx'),
      'utf8'
    );

    assert.ok(hookSrc.split('\n').length < 800, 'useStudioStageEconomy.ts must stay <800 lines');
    assert.doesNotMatch(hookSrc, /from\s+['"]three(?:\/|['"])/);
    assert.doesNotMatch(hookSrc, /StoreModal\.jsx/);
    assert.match(hookSrc, /guardUserPermission\(user,\s*'btn:outfits:store'\)/);
    assert.match(hookSrc, /guardUserPermission\(user,\s*'btn:outfits:stage_bg'\)/);
    assert.match(hookSrc, /onRequestPremiumFeature\('place_backdrop'/);
    assert.match(hookSrc, /export function useStudioStageEconomy/);

    assert.match(
      studioSrc,
      /import\s*\{\s*useStudioStageEconomy\s*\}\s*from\s*'\.\/studio\/useStudioStageEconomy\.ts';/
    );
    assert.doesNotMatch(studioSrc, /from\s*'\.\.\/utils\/stageBackgroundCatalog\.ts'/);
    assert.doesNotMatch(studioSrc, /from\s*'\.\.\/services\/economyCloudSync\.ts'/);
    assert.match(studioSrc, /isEquippedStageOutdoor/);
    assert.match(studioSrc, /<LazyStoreModalHost/);
  });
});

describe('Draw results wait for server confirmation', () => {
  function createMemoryEconomyEnv(initialState: ReturnType<typeof createInitialEconomyState>) {
    let stored = normalizeEconomyState(initialState);
    let reactState = stored;
    const toasts: string[] = [];
    const latestVersionRef = { current: stored.version ?? 0 };
    const queueEpochRef = { current: 1 };
    const saves: Array<ReturnType<typeof createInitialEconomyState>> = [];
    return {
      getStored: () => stored,
      getReactState: () => reactState,
      getToasts: () => toasts,
      getSaves: () => saves,
      latestVersionRef,
      queueEpochRef,
      depsBase: {
        loadState: () => stored,
        saveState: (next: ReturnType<typeof createInitialEconomyState>) => {
          stored = normalizeEconomyState(next);
          saves.push(stored);
          return stored;
        },
        setEconomyState: (updater: unknown) => {
          reactState =
            typeof updater === 'function'
              ? (updater as (prev: typeof reactState) => typeof reactState)(reactState)
              : (updater as typeof reactState);
        },
        latestVersionRef,
        queueEpochRef,
        enqueuedEpoch: 1,
        showToast: (msg: string) => {
          toasts.push(msg);
        },
      },
    };
  }

  it('an answer without a clear yes and a server state is not shown as a result', async () => {
    const initial = normalizeEconomyState({ ...createInitialEconomyState(), iBalance: 20, version: 3 });
    const roll = rollBackgroundGacha(initial, '2026-12-26', () => 0.25);
    for (const answer of [null, {}, { ok: true }]) {
      const env = createMemoryEconomyEnv(initial);
      const result = await executeMemberEconomyTx(
        roll.nextState,
        { txType: 'gacha_draw', usedFreeDraw: false, eventDate: '2026-12-26' },
        { ...env.depsBase, lang: 'ko', requestTx: async () => answer }
      );
      assert.equal(result.ok, false);
      assert.equal(result.txStatus, 'unreachable');
      assert.equal(env.getStored().iBalance, 20);
    }
  });

  it('accepted: waits for server response before updating state and adopts authoritative state on 200', async () => {
    const initial = normalizeEconomyState({
      ...createInitialEconomyState(),
      iBalance: 20,
      version: 3,
      lastFreeDrawDate: '2026-12-26',
    });
    const roll = rollBackgroundGacha(initial, '2026-12-26', () => 0.25);
    assert.equal(roll.ok, true);
    const env = createMemoryEconomyEnv(initial);
    let resolveServer!: (val: {
      ok: boolean;
      state: {
        iBalance: number;
        attendanceDates: string[];
        ownedBackgroundIds: string[];
        ownedCounts: Record<string, number>;
        guaranteedPrisms: { B: number; A: number; S: number };
        freeDrawDate: string | null;
        version: number;
        synced: boolean;
      };
    }) => void;

    const txPromise = executeMemberEconomyTx(
      roll.nextState,
      { txType: 'gacha_draw', usedFreeDraw: false, eventDate: '2026-12-26' },
      {
        ...env.depsBase,
        lang: 'ko',
        requestTx: () =>
          new Promise((resolve) => {
            resolveServer = resolve;
          }),
      }
    );

    assert.equal(env.getSaves().length, 0);
    assert.equal(env.getStored().iBalance, 20);
    assert.equal(env.getReactState().iBalance, 20);

    resolveServer({
      ok: true,
      state: {
        iBalance: 10,
        attendanceDates: [],
        ownedBackgroundIds: roll.nextState.unlockedIds,
        ownedCounts: roll.nextState.ownedCounts,
        guaranteedPrisms: roll.nextState.guaranteedPrisms,
        freeDrawDate: '2026-12-26',
        version: 4,
        synced: true,
      },
    });

    const result = await txPromise;
    assert.equal(result.ok, true);
    assert.equal(result.txStatus, 'accepted');
    assert.equal(result.state.iBalance, 10);
    assert.equal(result.state.version, 4);
    assert.equal(env.latestVersionRef.current, 4);
    assert.equal(env.getReactState().iBalance, 10);
    assert.equal(env.getToasts().length, 0);
  });

  it('refused: reverts to server state on 409 conflict and says nothing was used in both languages', async () => {
    const initial = normalizeEconomyState({
      ...createInitialEconomyState(),
      iBalance: 10,
      version: 2,
      lastFreeDrawDate: '2026-12-26',
    });
    const roll = rollBackgroundGacha(initial, '2026-12-26', () => 0.01);
    assert.equal(roll.ok, true);

    for (const lang of ['ko', 'en'] as const) {
      const env = createMemoryEconomyEnv(initial);
      const serverState = {
        iBalance: 0,
        attendanceDates: [],
        ownedBackgroundIds: [DEFAULT_STAGE_BACKGROUND_ID],
        ownedCounts: { [DEFAULT_STAGE_BACKGROUND_ID]: 1 },
        guaranteedPrisms: { B: 0, A: 0, S: 0 },
        freeDrawDate: '2026-12-26',
        version: 5,
        synced: true,
      };
      const result = await executeMemberEconomyTx(
        roll.nextState,
        { txType: 'gacha_draw', usedFreeDraw: false, eventDate: '2026-12-26' },
        {
          ...env.depsBase,
          lang,
          requestTx: async () => {
            const err = new Error('conflict') as Error & {
              status: number;
              data: { code: string; state: typeof serverState };
            };
            err.status = 409;
            err.data = { code: 'ECONOMY_STALE_VERSION', state: serverState };
            throw err;
          },
        }
      );

      assert.equal(result.ok, false);
      assert.equal(result.txStatus, 'refused');
      assert.equal(result.errorCode, 'ECONOMY_STALE_VERSION');
      assert.equal(result.state.iBalance, 0);
      assert.equal(result.state.version, 5);
      assert.equal(result.state.unlockedIds.includes(roll.background.id), false);
      assert.equal(env.latestVersionRef.current, 5);
      assert.equal(env.queueEpochRef.current, 2);
      assert.equal(env.getReactState().iBalance, 0);
      assert.equal(result.errorMessage, formatEconomyTxErrorMessage('refused', lang));
      assert.equal(env.getToasts()[0], result.errorMessage);
      if (lang === 'ko') {
        assert.match(result.errorMessage ?? '', /아무것도 쓰지 않았어요/);
      } else {
        assert.match(result.errorMessage ?? '', /nothing was used/i);
      }
    }
  });

  it('refused: rolls back to previous state on non-409 server refusal or ok:false response', async () => {
    const initial = normalizeEconomyState({
      ...createInitialEconomyState(),
      iBalance: 30,
      version: 2,
      guaranteedPrisms: { B: 1, A: 0, S: 0 },
    });
    const prismRoll = consumeGuaranteedPrism(initial, 'B', () => 0.2);
    assert.equal(prismRoll.ok, true);

    const env500 = createMemoryEconomyEnv(initial);
    const res500 = await executeMemberEconomyTx(
      prismRoll.nextState,
      { txType: 'prism_draw', prismTier: 'B' },
      {
        ...env500.depsBase,
        lang: 'ko',
        requestTx: async () => {
          const err = new Error('server error') as Error & { status: number };
          err.status = 500;
          throw err;
        },
      }
    );
    assert.equal(res500.ok, false);
    assert.equal(res500.txStatus, 'refused');
    assert.equal(res500.state.guaranteedPrisms.B, 1);
    assert.equal(res500.state.iBalance, 30);

    const envOkFalse = createMemoryEconomyEnv(initial);
    const resOkFalse = await executeMemberEconomyTx(
      prismRoll.nextState,
      { txType: 'prism_draw', prismTier: 'B' },
      {
        ...envOkFalse.depsBase,
        lang: 'en',
        requestTx: async () => ({ ok: false, code: 'INSUFFICIENT_PRISM' }),
      }
    );
    assert.equal(resOkFalse.ok, false);
    assert.equal(resOkFalse.txStatus, 'refused');
    assert.equal(resOkFalse.errorCode, 'INSUFFICIENT_PRISM');
    assert.equal(resOkFalse.state.guaranteedPrisms.B, 1);
    assert.match(resOkFalse.errorMessage ?? '', /nothing was used/i);
  });

  it('no answer: bumps queue epoch, keeps prior state, and says the result could not be confirmed', async () => {
    const initial = normalizeEconomyState({
      ...createInitialEconomyState(),
      iBalance: 90,
      version: 7,
      lastFreeDrawDate: '2026-12-26',
    });
    const multiRoll = rollBackgroundGachaMulti(initial, STORE_MULTI_DRAW_COUNT, () => 0.25);
    assert.equal(multiRoll.ok, true);

    const unreachableErrors: unknown[] = [
      new TypeError('Failed to fetch'),
      Object.assign(new Error('offline'), { status: 0, isBackendUnavailable: true }),
      Object.assign(new Error('timeout'), { status: 0, isTimeout: true }),
      Object.assign(new Error('gateway'), { status: 503, isBackendUnavailable: true }),
    ];

    for (const [idx, err] of unreachableErrors.entries()) {
      const lang = idx % 2 === 0 ? 'ko' : 'en';
      const env = createMemoryEconomyEnv(initial);
      const res = await executeMemberEconomyTx(
        multiRoll.nextState,
        { txType: 'gacha_multi_draw', drawCount: 10 },
        {
          ...env.depsBase,
          lang,
          requestTx: async () => {
            throw err;
          },
        }
      );

      assert.equal(res.ok, false);
      assert.equal(res.txStatus, 'unreachable');
      assert.equal(res.state.iBalance, 90);
      assert.equal(env.queueEpochRef.current, 2);
      assert.equal(env.getReactState().iBalance, 90);
      assert.equal(res.errorMessage, formatEconomyTxErrorMessage('unreachable', lang));
      if (lang === 'ko') {
        assert.match(res.errorMessage ?? '', /확인하지 못했어요/);
        assert.doesNotMatch(res.errorMessage ?? '', /아무것도 쓰지 않았어요/);
      } else {
        assert.match(res.errorMessage ?? '', /could not reach the server to confirm/i);
        assert.doesNotMatch(res.errorMessage ?? '', /nothing was used/i);
      }
    }

    const cancelledEnv = createMemoryEconomyEnv(initial);
    cancelledEnv.queueEpochRef.current = 9;
    let called = false;
    const cancelledRes = await executeMemberEconomyTx(
      multiRoll.nextState,
      { txType: 'gacha_multi_draw', drawCount: 10 },
      {
        ...cancelledEnv.depsBase,
        lang: 'ko',
        requestTx: async () => {
          called = true;
          return { ok: true };
        },
      }
    );
    assert.equal(called, false);
    assert.equal(cancelledRes.ok, false);
    assert.equal(cancelledRes.errorCode, 'ECONOMY_QUEUE_CANCELLED');
  });

  it('sample account keeps local flow and applied toast only fires when equipped background changed', () => {
    const sampleUser = { id: 0, isSampleDemo: true };
    assert.equal(isMemberEconomySyncEligible(sampleUser, false), false);
    assert.equal(isMemberEconomySyncEligible({ id: 7, isSampleDemo: false }, true), false);

    const demoInitial = resolveInitialStudioEconomyState(true, createInitialEconomyState());
    const localDraw = rollBackgroundGacha(demoInitial, '2026-12-26', () => 0.25);
    assert.equal(localDraw.ok, true);
    const localMapped = toStoreSingleDrawResult(localDraw);
    assert.equal(localMapped.drawnItem.id, localDraw.background.id);

    const refusedEquip = applyDemoStageBackgroundEquip(demoInitial, 's_grand_paris_atelier');
    assert.equal(
      didStageBackgroundEquipChange(demoInitial, refusedEquip, 's_grand_paris_atelier'),
      false
    );
    assert.equal(
      didStageBackgroundEquipChange(demoInitial, demoInitial, demoInitial.equippedBackgroundId),
      false
    );
    const realEquip = applyDemoStageBackgroundEquip(demoInitial, 'c_atelier_plaster');
    assert.equal(
      didStageBackgroundEquipChange(demoInitial, realEquip, 'c_atelier_plaster'),
      true
    );

    const storeSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/StoreModal.jsx'),
      'utf8'
    );
    const hookSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/studio/useStudioStageEconomy.ts'),
      'utf8'
    );
    assert.match(storeSrc, /typeof maybeResult\.then !== 'function'/);
    assert.match(storeSrc, /drawInFlightRef\.current/);
    assert.match(storeSrc, /aria-busy=/);
    assert.match(storeSrc, /data-store-error="true"/);
    assert.match(storeSrc, /role="alert"/);
    assert.match(storeSrc, /확인 중\.\.\./);
    assert.match(storeSrc, /Confirming\.\.\./);
    assert.match(hookSrc, /if \(!isMemberEconomyAccount\)/);
    assert.match(hookSrc, /commitMemberEconomyTx/);
    assert.match(hookSrc, /txInFlightRef\.current/);
    assert.match(hookSrc, /didStageBackgroundEquipChange\(prev, next, bgId\)/);
  });

  it('documents that S and S+ both craft an S prism in all three StoreModal copy spots', () => {
    assert.equal(resolveSynthesisPrismTier('S'), 'S');
    assert.equal(resolveSynthesisPrismTier('S+'), 'S');

    const storeSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/StoreModal.jsx'),
      'utf8'
    );
    const storeCodeOnly = storeSrc
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    const koMatches = storeCodeOnly.match(/상위 기본 등급[^'\n`]*\(S, S\+는 S 프리즘\)/g) ?? [];
    const enMatches = storeCodeOnly.match(/higher base-tier[^'\n`]*\(S and S\+ give an S prism\)/g) ?? [];
    const koTotal = storeCodeOnly.match(/상위 기본 등급/g) ?? [];
    const enTotal = storeCodeOnly.match(/higher base-tier/g) ?? [];

    assert.equal(koTotal.length, 3);
    assert.equal(enTotal.length, 3);
    assert.equal(koMatches.length, 3);
    assert.equal(enMatches.length, 3);
  });

  it('shows 10/10 and crafted prism instead of 0 owned in GachaPortalFallback2D when a prism is made', () => {
    const fallbackSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/gacha/GachaPortalFallback2D.tsx'),
      'utf8'
    );
    assert.match(fallbackSrc, /\bSYNTHESIS_STACK_REQUIRED\b/);
    assert.match(fallbackSrc, /function formatFallbackOutcomeMeta\(/);
    assert.match(fallbackSrc, /if \(entry\.craftedPrismTier !== null\)/);
    assert.match(
      fallbackSrc,
      /\$\{SYNTHESIS_STACK_REQUIRED\}\/\$\{SYNTHESIS_STACK_REQUIRED\} · \$\{entry\.craftedPrismTier\}등급 프리즘 생성/
    );
    assert.match(
      fallbackSrc,
      /\$\{SYNTHESIS_STACK_REQUIRED\}\/\$\{SYNTHESIS_STACK_REQUIRED\} · \$\{entry\.craftedPrismTier\}-Tier Prism Crafted/
    );
    assert.match(fallbackSrc, /\{bg\.tier\} · \{formatFallbackOutcomeMeta\(outcome, lang\)\}/);
    assert.match(fallbackSrc, /\{formatFallbackOutcomeMeta\(item, lang, true\)\}/);

    const craftedIdx = fallbackSrc.indexOf('if (entry.craftedPrismTier !== null)');
    const newIdx = fallbackSrc.indexOf('if (entry.isNewUnlock)');
    assert.ok(craftedIdx > -1 && newIdx > craftedIdx);
  });
});

describe('Store state stays bound to the current device member', () => {
  function createMemoryStorage(initial: Record<string, string> = {}) {
    const map = new Map<string, string>(Object.entries(initial));
    return {
      getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
      setItem: (key: string, value: string) => {
        map.set(key, String(value));
      },
      removeItem: (key: string) => {
        map.delete(key);
      },
      clear: () => {
        map.clear();
      },
      getRaw: (key: string) => (map.has(key) ? map.get(key)! : null),
    };
  }

  function withEconomyBrowserEnv(
    initial: Record<string, string>,
    fn: (ctx: {
      storage: ReturnType<typeof createMemoryStorage>;
      events: Array<{ type: string; detail?: unknown }>;
    }) => void | Promise<void>
  ): Promise<void> {
    const storage = createMemoryStorage(initial);
    const events: Array<{ type: string; detail?: unknown }> = [];
    const prevWindowDesc = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const prevLocalStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const prevMember = getCurrentDeviceMemberId();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      writable: true,
      value: storage,
    });
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: {
        localStorage: storage,
        dispatchEvent: (ev: Event) => {
          events.push({ type: ev.type, detail: (ev as CustomEvent).detail });
          return true;
        },
      },
    });
    const restore = () => {
      setCurrentDeviceMemberId(prevMember);
      if (prevLocalStorageDesc) {
        Object.defineProperty(globalThis, 'localStorage', prevLocalStorageDesc);
      } else {
        delete (globalThis as { localStorage?: unknown }).localStorage;
      }
      if (prevWindowDesc) {
        Object.defineProperty(globalThis, 'window', prevWindowDesc);
      } else {
        delete (globalThis as { window?: unknown }).window;
      }
    };
    return Promise.resolve()
      .then(() => fn({ storage, events }))
      .finally(restore);
  }

  it('(1) loads state only for its owner while signed-out and sample use keep their own state', async () => {
    await withEconomyBrowserEnv({}, ({ storage }) => {
      setCurrentDeviceMemberId('101');
      storage.setItem(DEVICE_OWNER_STORAGE_KEY, '101');
      const memberA = normalizeEconomyState({
        ...createInitialEconomyState(),
        iBalance: 250,
        unlockedIds: [DEFAULT_STAGE_BACKGROUND_ID, 's_grand_paris_atelier'],
        ownedCounts: { [DEFAULT_STAGE_BACKGROUND_ID]: 3, s_grand_paris_atelier: 1 },
        guaranteedPrisms: { B: 2, A: 1, S: 0 },
        totalDraws: 7,
        lastFreeDrawDate: '2026-12-26',
        version: 5,
      });
      const savedA = saveStoredEconomyState(memberA);
      assert.equal('ownerId' in savedA, false);
      const rawA = JSON.parse(
        storage.getRaw(getEconomyStorageKeyForOwner('101')) || '{}'
      ) as { ownerId?: string };
      assert.equal(rawA.ownerId, '101');

      const loadedA = loadStoredEconomyState();
      assert.equal(loadedA.iBalance, 250);
      assert.equal(loadedA.unlockedIds.includes('s_grand_paris_atelier'), true);
      assert.deepEqual(loadedA.guaranteedPrisms, { B: 2, A: 1, S: 0 });
      assert.equal(loadedA.totalDraws, 7);

      setCurrentDeviceMemberId('202');
      const loadedB = loadStoredEconomyState();
      assert.deepEqual(loadedB, createInitialEconomyState());

      setCurrentDeviceMemberId(GUEST_DEVICE_OWNER_ID);
      const loadedGuestOnMemberDevice = loadStoredEconomyState();
      assert.deepEqual(loadedGuestOnMemberDevice, createInitialEconomyState());

      // Cross-tab owner change hides the previous tab member's stored state.
      setCurrentDeviceMemberId('101');
      storage.setItem(DEVICE_OWNER_STORAGE_KEY, '202');
      assert.deepEqual(loadStoredEconomyState(), createInitialEconomyState());
    });

    const legacyGuestRaw = JSON.stringify({
      ...createInitialEconomyState(),
      iBalance: 80,
      totalDraws: 3,
      unlockedIds: [DEFAULT_STAGE_BACKGROUND_ID, 'b_seoul_cafe_terrace'],
    });
    await withEconomyBrowserEnv({ [ECONOMY_STORAGE_KEY]: legacyGuestRaw }, ({ storage }) => {
      setCurrentDeviceMemberId(GUEST_DEVICE_OWNER_ID);
      const guestLoaded = loadStoredEconomyState();
      assert.equal(guestLoaded.iBalance, 80);
      assert.equal(guestLoaded.totalDraws, 3);
      assert.equal(guestLoaded.unlockedIds.includes('b_seoul_cafe_terrace'), true);

      saveStoredEconomyState({ ...guestLoaded, iBalance: 90 });
      const rawGuest = JSON.parse(
        storage.getRaw(getEconomyStorageKeyForOwner(GUEST_DEVICE_OWNER_ID)) || '{}'
      ) as { ownerId?: string };
      assert.equal(rawGuest.ownerId, GUEST_DEVICE_OWNER_ID);
      assert.equal(loadStoredEconomyState().iBalance, 90);

      setCurrentDeviceMemberId('202');
      assert.deepEqual(loadStoredEconomyState(), createInitialEconomyState());
    });

    await withEconomyBrowserEnv(
      {
        [DEVICE_OWNER_STORAGE_KEY]: '101',
        [ECONOMY_STORAGE_KEY]: legacyGuestRaw,
      },
      ({ storage, events }) => {
        setCurrentDeviceMemberId(GUEST_DEVICE_OWNER_ID);
        assert.deepEqual(loadStoredEconomyState(), createInitialEconomyState());
        saveStoredEconomyState({ ...createInitialEconomyState(), iBalance: 45 });
        assert.equal(storage.getRaw(ECONOMY_STORAGE_KEY), legacyGuestRaw);
        assert.equal(events.length, 0);
      }
    );
  });

  it('(2) old ownerless state is ignored by signed-in members and never sent to the server', async () => {
    const legacyRaw = JSON.stringify({
      ...createInitialEconomyState(),
      iBalance: 500,
      unlockedIds: [DEFAULT_STAGE_BACKGROUND_ID, 's_grand_paris_atelier'],
      ownedCounts: { [DEFAULT_STAGE_BACKGROUND_ID]: 4, s_grand_paris_atelier: 1 },
      guaranteedPrisms: { B: 2, A: 1, S: 1 },
      attendanceDates: ['2026-12-20'],
      totalDraws: 12,
      lastFreeDrawDate: '2026-12-20',
      version: 0,
    });

    await withEconomyBrowserEnv(
      {
        [DEVICE_OWNER_STORAGE_KEY]: '202',
        [DEVICE_LEGACY_ADOPTED_OWNER_STORAGE_KEY]: '202',
        [ECONOMY_STORAGE_KEY]: legacyRaw,
      },
      async ({ storage }) => {
        setCurrentDeviceMemberId('202');
        assert.equal(hasOwnedStoredEconomyState(), false);
        assert.deepEqual(loadStoredEconomyState(), createInitialEconomyState());

        const requestsUnsynced: Array<{ path: string; method: string; body?: string }> = [];
        let reactUnsynced = createInitialEconomyState();
        const hydratedUnsyncedRef = { current: false };
        const versionUnsyncedRef = { current: 9 };
        await hydrateMemberEconomyFromCloud({
          isCancelled: () => false,
          expectedOwnerId: '202',
          hydratedRef: hydratedUnsyncedRef,
          latestVersionRef: versionUnsyncedRef,
          setEconomyState: (updater) => {
            reactUnsynced = typeof updater === 'function' ? updater(reactUnsynced) : updater;
          },
          requestApi: async (reqPath, init) => {
            requestsUnsynced.push({
              path: reqPath,
              method: init?.method || 'GET',
              body: typeof init?.body === 'string' ? init.body : undefined,
            });
            return {
              state: {
                iBalance: 0,
                attendanceDates: [],
                ownedBackgroundIds: [],
                ownedCounts: {},
                guaranteedPrisms: { B: 0, A: 0, S: 0 },
                freeDrawDate: null,
                version: 0,
                synced: false,
              },
            };
          },
        });
        assert.deepEqual(
          requestsUnsynced.map((r) => `${r.method} ${r.path}`),
          ['GET /user/economy']
        );
        assert.deepEqual(reactUnsynced, createInitialEconomyState());
        assert.equal(versionUnsyncedRef.current, 0);
        assert.equal(hydratedUnsyncedRef.current, true);

        const requestsSynced: Array<{ path: string; method: string }> = [];
        let reactSynced = createInitialEconomyState();
        const hydratedSyncedRef = { current: false };
        const versionSyncedRef = { current: 0 };
        await hydrateMemberEconomyFromCloud({
          isCancelled: () => false,
          expectedOwnerId: '202',
          hydratedRef: hydratedSyncedRef,
          latestVersionRef: versionSyncedRef,
          setEconomyState: (updater) => {
            reactSynced = typeof updater === 'function' ? updater(reactSynced) : updater;
          },
          requestApi: async (reqPath, init) => {
            requestsSynced.push({ path: reqPath, method: init?.method || 'GET' });
            return {
              state: {
                iBalance: 75,
                attendanceDates: [],
                ownedBackgroundIds: [DEFAULT_STAGE_BACKGROUND_ID],
                ownedCounts: { [DEFAULT_STAGE_BACKGROUND_ID]: 1 },
                guaranteedPrisms: { B: 0, A: 0, S: 0 },
                freeDrawDate: null,
                version: 4,
                synced: true,
              },
            };
          },
        });
        assert.deepEqual(
          requestsSynced.map((r) => `${r.method} ${r.path}`),
          ['GET /user/economy']
        );
        assert.equal(reactSynced.iBalance, 75);
        assert.equal(reactSynced.version, 4);
        assert.deepEqual(reactSynced.unlockedIds, [DEFAULT_STAGE_BACKGROUND_ID]);
        assert.equal(versionSyncedRef.current, 4);
        const savedJson = JSON.parse(
          storage.getRaw(getEconomyStorageKeyForOwner('202')) || '{}'
        ) as {
          ownerId?: string;
          iBalance?: number;
        };
        assert.equal(savedJson.ownerId, '202');
        assert.equal(savedJson.iBalance, 75);
      }
    );
  });

  it('(3) saving after the account changed writes nothing', async () => {
    await withEconomyBrowserEnv({}, ({ storage, events }) => {
      setCurrentDeviceMemberId('101');
      storage.setItem(DEVICE_OWNER_STORAGE_KEY, '101');
      saveStoredEconomyState(
        normalizeEconomyState({ ...createInitialEconomyState(), iBalance: 120, version: 3 })
      );
      const memberAKey = getEconomyStorageKeyForOwner('101');
      const originalRaw = storage.getRaw(memberAKey);

      setCurrentDeviceMemberId('202');
      storage.setItem(DEVICE_OWNER_STORAGE_KEY, '202');
      events.length = 0;

      const blocked = saveStoredEconomyState(
        normalizeEconomyState({ ...createInitialEconomyState(), iBalance: 999, version: 9 }),
        { expectedOwnerId: '101' }
      );
      assert.equal(blocked, null);
      assert.equal(storage.getRaw(memberAKey), originalRaw);
      assert.equal(events.length, 0);

      // Cross-tab switch while this tab still holds the old member ID.
      setCurrentDeviceMemberId('101');
      storage.setItem(DEVICE_OWNER_STORAGE_KEY, '202');
      const blockedCrossTab = saveStoredEconomyState(
        normalizeEconomyState({ ...createInitialEconomyState(), iBalance: 777 }),
        { expectedOwnerId: '101' }
      );
      assert.equal(blockedCrossTab, null);
      assert.equal(storage.getRaw(memberAKey), originalRaw);
      assert.equal(events.length, 0);
    });
  });

  it('(4) late answers of a draw or hydration started under the old account change nothing', async () => {
    await withEconomyBrowserEnv({}, async ({ storage }) => {
      setCurrentDeviceMemberId('101');
      storage.setItem(DEVICE_OWNER_STORAGE_KEY, '101');
      const memberA = normalizeEconomyState({
        ...createInitialEconomyState(),
        iBalance: 20,
        version: 3,
        lastFreeDrawDate: '2026-12-26',
      });
      saveStoredEconomyState(memberA);
      const roll = rollBackgroundGacha(memberA, '2026-12-26', () => 0.01);
      assert.equal(roll.ok, true);

      let resolveAccepted!: (val: {
        ok: boolean;
        state: {
          iBalance: number;
          attendanceDates: string[];
          ownedBackgroundIds: string[];
          ownedCounts: Record<string, number>;
          guaranteedPrisms: { B: number; A: number; S: number };
          freeDrawDate: string | null;
          version: number;
          synced: boolean;
        };
      }) => void;
      let reactState = memberA;
      const latestVersionRef = { current: 3 };
      const queueEpochRef = { current: 1 };
      const toasts: string[] = [];

      const lateAcceptPromise = executeMemberEconomyTx(
        roll.nextState,
        { txType: 'gacha_draw', usedFreeDraw: false, eventDate: '2026-12-26' },
        {
          requestTx: () =>
            new Promise((resolve) => {
              resolveAccepted = resolve;
            }),
          loadState: loadStoredEconomyState,
          saveState: saveStoredEconomyState,
          setEconomyState: (updater) => {
            reactState = typeof updater === 'function' ? updater(reactState) : updater;
          },
          latestVersionRef,
          queueEpochRef,
          enqueuedEpoch: 1,
          expectedOwnerId: '101',
          lang: 'ko',
          showToast: (msg) => {
            toasts.push(msg);
          },
        }
      );

      setCurrentDeviceMemberId('202');
      storage.setItem(DEVICE_OWNER_STORAGE_KEY, '202');
      const memberB = normalizeEconomyState({
        ...createInitialEconomyState(),
        iBalance: 40,
        version: 2,
      });
      saveStoredEconomyState(memberB);
      const memberBKey = getEconomyStorageKeyForOwner('202');
      const memberBRaw = storage.getRaw(memberBKey);
      reactState = memberB;
      latestVersionRef.current = 2;

      resolveAccepted({
        ok: true,
        state: {
          iBalance: 10,
          attendanceDates: [],
          ownedBackgroundIds: roll.nextState.unlockedIds,
          ownedCounts: roll.nextState.ownedCounts,
          guaranteedPrisms: { B: 0, A: 0, S: 1 },
          freeDrawDate: '2026-12-26',
          version: 4,
          synced: true,
        },
      });

      const lateAcceptRes = await lateAcceptPromise;
      assert.equal(lateAcceptRes.ok, false);
      assert.equal(lateAcceptRes.errorCode, 'ECONOMY_QUEUE_CANCELLED');
      assert.equal(storage.getRaw(memberBKey), memberBRaw);
      assert.equal(reactState.iBalance, 40);
      assert.equal(latestVersionRef.current, 2);
      assert.equal(queueEpochRef.current, 1);
      assert.equal(toasts.length, 0);

      // Late 409 conflict rejection under old member also leaves the new member untouched.
      setCurrentDeviceMemberId('101');
      storage.setItem(DEVICE_OWNER_STORAGE_KEY, '101');
      let rejectConflict!: (err: unknown) => void;
      const lateRejectPromise = executeMemberEconomyTx(
        roll.nextState,
        { txType: 'gacha_draw', usedFreeDraw: false, eventDate: '2026-12-26' },
        {
          requestTx: () =>
            new Promise((_resolve, reject) => {
              rejectConflict = reject;
            }),
          loadState: loadStoredEconomyState,
          saveState: saveStoredEconomyState,
          setEconomyState: (updater) => {
            reactState = typeof updater === 'function' ? updater(reactState) : updater;
          },
          latestVersionRef,
          queueEpochRef,
          enqueuedEpoch: 1,
          expectedOwnerId: '101',
          lang: 'ko',
          showToast: (msg) => {
            toasts.push(msg);
          },
        }
      );
      setCurrentDeviceMemberId('202');
      storage.setItem(DEVICE_OWNER_STORAGE_KEY, '202');
      rejectConflict(
        Object.assign(new Error('conflict'), {
          status: 409,
          data: {
            code: 'ECONOMY_STALE_VERSION',
            state: {
              iBalance: 5,
              attendanceDates: [],
              ownedBackgroundIds: [DEFAULT_STAGE_BACKGROUND_ID],
              ownedCounts: { [DEFAULT_STAGE_BACKGROUND_ID]: 1 },
              guaranteedPrisms: { B: 0, A: 0, S: 0 },
              freeDrawDate: '2026-12-26',
              version: 9,
              synced: true,
            },
          },
        })
      );
      const lateRejectRes = await lateRejectPromise;
      assert.equal(lateRejectRes.ok, false);
      assert.equal(lateRejectRes.errorCode, 'ECONOMY_QUEUE_CANCELLED');
      assert.equal(storage.getRaw(memberBKey), memberBRaw);
      assert.equal(reactState.iBalance, 40);
      assert.equal(latestVersionRef.current, 2);
      assert.equal(queueEpochRef.current, 1);
      assert.equal(toasts.length, 0);

      // Late hydration answer under old member writes nothing and leaves new member untouched.
      setCurrentDeviceMemberId('101');
      storage.setItem(DEVICE_OWNER_STORAGE_KEY, '101');
      let resolveHydrate!: (val: unknown) => void;
      const oldHydratedRef = { current: false };
      const lateHydratePromise = hydrateMemberEconomyFromCloud({
        isCancelled: () => false,
        expectedOwnerId: '101',
        hydratedRef: oldHydratedRef,
        latestVersionRef,
        setEconomyState: (updater) => {
          reactState = typeof updater === 'function' ? updater(reactState) : updater;
        },
        requestApi: () =>
          new Promise((resolve) => {
            resolveHydrate = resolve;
          }),
      });
      setCurrentDeviceMemberId('202');
      storage.setItem(DEVICE_OWNER_STORAGE_KEY, '202');
      resolveHydrate({
        state: {
          iBalance: 888,
          attendanceDates: [],
          ownedBackgroundIds: [DEFAULT_STAGE_BACKGROUND_ID],
          ownedCounts: { [DEFAULT_STAGE_BACKGROUND_ID]: 1 },
          guaranteedPrisms: { B: 0, A: 0, S: 0 },
          freeDrawDate: null,
          version: 10,
          synced: true,
        },
      });
      await lateHydratePromise;
      assert.equal(oldHydratedRef.current, false);
      assert.equal(storage.getRaw(memberBKey), memberBRaw);
      assert.equal(reactState.iBalance, 40);
      assert.equal(latestVersionRef.current, 2);
    });
  });

  it('(5) signing back in on the same device shows the server state', async () => {
    await withEconomyBrowserEnv({}, async ({ storage }) => {
      setCurrentDeviceMemberId('202');
      storage.setItem(DEVICE_OWNER_STORAGE_KEY, '202');
      saveStoredEconomyState(
        normalizeEconomyState({ ...createInitialEconomyState(), iBalance: 40, version: 2 })
      );

      setCurrentDeviceMemberId('101');
      storage.setItem(DEVICE_OWNER_STORAGE_KEY, '101');
      assert.deepEqual(loadStoredEconomyState(), createInitialEconomyState());

      let reactState = createInitialEconomyState();
      const hydratedRef = { current: false };
      const latestVersionRef = { current: 0 };
      await hydrateMemberEconomyFromCloud({
        isCancelled: () => false,
        expectedOwnerId: '101',
        hydratedRef,
        latestVersionRef,
        setEconomyState: (updater) => {
          reactState = typeof updater === 'function' ? updater(reactState) : updater;
        },
        requestApi: async () => ({
          state: {
            iBalance: 85,
            attendanceDates: ['2026-12-25'],
            ownedBackgroundIds: [DEFAULT_STAGE_BACKGROUND_ID, 'a_hannam_flagship'],
            ownedCounts: { [DEFAULT_STAGE_BACKGROUND_ID]: 2, a_hannam_flagship: 1 },
            guaranteedPrisms: { B: 1, A: 0, S: 0 },
            freeDrawDate: '2026-12-25',
            version: 6,
            synced: true,
          },
        }),
      });
      assert.equal(hydratedRef.current, true);
      assert.equal(reactState.iBalance, 85);
      assert.equal(reactState.version, 6);
      assert.equal(reactState.unlockedIds.includes('a_hannam_flagship'), true);
      assert.equal(latestVersionRef.current, 6);
      const saved = JSON.parse(
        storage.getRaw(getEconomyStorageKeyForOwner('101')) || '{}'
      ) as {
        ownerId?: string;
        iBalance?: number;
      };
      assert.equal(saved.ownerId, '101');
      assert.equal(saved.iBalance, 85);
    });
  });

  it('(6) ignores root _fromOfflineCache and offlineQueued answers so member A cache is never shown or saved for member B', async () => {
    const memberACached = {
      iBalance: 600,
      attendanceDates: ['2026-12-24'],
      ownedBackgroundIds: [DEFAULT_STAGE_BACKGROUND_ID, 's_grand_paris_atelier'],
      ownedCounts: { [DEFAULT_STAGE_BACKGROUND_ID]: 3, s_grand_paris_atelier: 1 },
      guaranteedPrisms: { B: 2, A: 1, S: 1 },
      freeDrawDate: '2026-12-24',
      version: 12,
      synced: true,
    };

    for (const answer of [
      { ok: true, _fromOfflineCache: true, state: memberACached },
      { ok: true, offlineQueued: true, state: memberACached },
      { ok: true, state: { ...memberACached, _fromOfflineCache: true } },
    ]) {
      await withEconomyBrowserEnv(
        { [DEVICE_OWNER_STORAGE_KEY]: '202' },
        async ({ storage, events }) => {
          setCurrentDeviceMemberId('202');
          const calls: string[] = [];
          let reactState = createInitialEconomyState();
          let setCalls = 0;
          const hydratedRef = { current: false };
          const latestVersionRef = { current: 0 };

          await hydrateMemberEconomyFromCloud({
            isCancelled: () => false,
            expectedOwnerId: '202',
            hydratedRef,
            latestVersionRef,
            setEconomyState: (updater) => {
              setCalls += 1;
              reactState = typeof updater === 'function' ? updater(reactState) : updater;
            },
            requestApi: async (reqPath, init) => {
              calls.push(`${init?.method || 'GET'} ${reqPath}`);
              return answer;
            },
          });

          assert.deepEqual(calls, ['GET /user/economy']);
          assert.equal(hydratedRef.current, false);
          assert.equal(setCalls, 0);
          assert.equal(reactState.iBalance, 0);
          assert.equal(reactState.unlockedIds.includes('s_grand_paris_atelier'), false);
          assert.equal(latestVersionRef.current, 0);
          assert.equal(storage.getRaw(getEconomyStorageKeyForOwner('202')), null);
          assert.equal(events.length, 0);
        }
      );
    }

    for (const putAnswer of [
      { ok: true, _fromOfflineCache: true, state: memberACached },
      { ok: true, offlineQueued: true, state: memberACached },
    ]) {
      await withEconomyBrowserEnv(
        { [DEVICE_OWNER_STORAGE_KEY]: '202' },
        async ({ storage }) => {
          setCurrentDeviceMemberId('202');
          const memberBLocal = normalizeEconomyState({
            ...createInitialEconomyState(),
            iBalance: 15,
            version: 1,
          });
          saveStoredEconomyState(memberBLocal);
          const calls: string[] = [];
          let reactState = memberBLocal;
          const hydratedRef = { current: false };
          const latestVersionRef = { current: 1 };

          await hydrateMemberEconomyFromCloud({
            isCancelled: () => false,
            expectedOwnerId: '202',
            hydratedRef,
            latestVersionRef,
            setEconomyState: (updater) => {
              reactState = typeof updater === 'function' ? updater(reactState) : updater;
            },
            requestApi: async (reqPath, init) => {
              const method = init?.method || 'GET';
              calls.push(`${method} ${reqPath}`);
              if (method === 'PUT') return putAnswer;
              return {
                state: {
                  iBalance: 0,
                  attendanceDates: [],
                  ownedBackgroundIds: [],
                  ownedCounts: {},
                  guaranteedPrisms: { B: 0, A: 0, S: 0 },
                  freeDrawDate: null,
                  version: 0,
                  synced: false,
                },
              };
            },
          });

          assert.deepEqual(calls, ['GET /user/economy', 'PUT /user/economy']);
          assert.equal(hydratedRef.current, false);
          assert.equal(reactState.iBalance, 15);
          assert.equal(reactState.unlockedIds.includes('s_grand_paris_atelier'), false);
          assert.equal(latestVersionRef.current, 1);
          const saved = JSON.parse(
            storage.getRaw(getEconomyStorageKeyForOwner('202')) || '{}'
          ) as {
            ownerId?: string;
            iBalance?: number;
            unlockedIds?: string[];
          };
          assert.equal(saved.ownerId, '202');
          assert.equal(saved.iBalance, 15);
          assert.equal(saved.unlockedIds?.includes('s_grand_paris_atelier'), false);
        }
      );
    }

    const txCases: Array<() => Promise<{ ok?: boolean; code?: string; state?: typeof memberACached; _fromOfflineCache?: boolean; offlineQueued?: boolean }>> = [
      async () => ({ ok: true, _fromOfflineCache: true, state: memberACached }),
      async () => ({ ok: true, offlineQueued: true, state: memberACached }),
      async () => ({ ok: false, offlineQueued: true, code: 'STALE', state: memberACached }),
      async () => {
        throw Object.assign(new Error('conflict'), {
          status: 409,
          data: { _fromOfflineCache: true, code: 'ECONOMY_STALE_VERSION', state: memberACached },
        });
      },
      async () => {
        throw Object.assign(new Error('conflict'), {
          status: 409,
          data: { offlineQueued: true, code: 'ECONOMY_STALE_VERSION', state: memberACached },
        });
      },
    ];

    for (const requestTx of txCases) {
      await withEconomyBrowserEnv({ [DEVICE_OWNER_STORAGE_KEY]: '202' }, async ({ storage }) => {
        setCurrentDeviceMemberId('202');
        const memberB = normalizeEconomyState({
          ...createInitialEconomyState(),
          iBalance: 20,
          version: 2,
          lastFreeDrawDate: '2026-12-26',
        });
        saveStoredEconomyState(memberB);
        const memberBKey = getEconomyStorageKeyForOwner('202');
        const memberBRaw = storage.getRaw(memberBKey);
        const roll = rollBackgroundGacha(memberB, '2026-12-26', () => 0.01);
        assert.equal(roll.ok, true);

        let reactState = memberB;
        let saveCalls = 0;
        let setCalls = 0;
        const latestVersionRef = { current: 2 };
        const queueEpochRef = { current: 1 };

        const res = await executeMemberEconomyTx(
          roll.nextState,
          { txType: 'gacha_draw', usedFreeDraw: false, eventDate: '2026-12-26' },
          {
            requestTx,
            loadState: loadStoredEconomyState,
            saveState: (next, options) => {
              saveCalls += 1;
              return saveStoredEconomyState(next, options);
            },
            setEconomyState: (updater) => {
              setCalls += 1;
              reactState = typeof updater === 'function' ? updater(reactState) : updater;
            },
            latestVersionRef,
            queueEpochRef,
            enqueuedEpoch: 1,
            expectedOwnerId: '202',
            lang: 'ko',
          }
        );

        assert.equal(res.ok, false);
        assert.equal(res.txStatus, 'unreachable');
        assert.equal(res.errorCode, undefined);
        assert.equal(saveCalls, 0);
        assert.equal(setCalls, 0);
        assert.equal(storage.getRaw(memberBKey), memberBRaw);
        assert.equal(reactState.iBalance, 20);
        assert.equal(reactState.unlockedIds.includes('s_grand_paris_atelier'), false);
        assert.equal(latestVersionRef.current, 2);
        assert.equal(queueEpochRef.current, 2);
      });
    }
  });

  it('(7) keeps one local slot per member and reads the old single slot once for its tagged owner', async () => {
    await withEconomyBrowserEnv({}, ({ storage }) => {
      const keyA = getEconomyStorageKeyForOwner('101');
      const keyB = getEconomyStorageKeyForOwner('202');
      assert.notEqual(keyA, keyB);

      setCurrentDeviceMemberId('101');
      storage.setItem(DEVICE_OWNER_STORAGE_KEY, '101');
      saveStoredEconomyState(
        normalizeEconomyState({ ...createInitialEconomyState(), iBalance: 250, version: 3 })
      );
      const rawA = storage.getRaw(keyA);

      setCurrentDeviceMemberId('202');
      storage.setItem(DEVICE_OWNER_STORAGE_KEY, '202');
      saveStoredEconomyState(
        normalizeEconomyState({ ...createInitialEconomyState(), iBalance: 40, version: 1 })
      );

      assert.equal(storage.getRaw(keyA), rawA);
      setCurrentDeviceMemberId('101');
      storage.setItem(DEVICE_OWNER_STORAGE_KEY, '101');
      assert.equal(loadStoredEconomyState().iBalance, 250);
    });

    const legacyTaggedA = JSON.stringify({
      ...createInitialEconomyState(),
      ownerId: '101',
      iBalance: 333,
      version: 2,
    });
    await withEconomyBrowserEnv({ [ECONOMY_STORAGE_KEY]: legacyTaggedA }, ({ storage }) => {
      setCurrentDeviceMemberId('202');
      storage.setItem(DEVICE_OWNER_STORAGE_KEY, '202');
      assert.deepEqual(loadStoredEconomyState(), createInitialEconomyState());
      assert.equal(storage.getRaw(ECONOMY_STORAGE_KEY), legacyTaggedA);

      saveStoredEconomyState(
        normalizeEconomyState({ ...createInitialEconomyState(), iBalance: 50, version: 1 })
      );
      assert.equal(storage.getRaw(ECONOMY_STORAGE_KEY), legacyTaggedA);
      const rawB = storage.getRaw(getEconomyStorageKeyForOwner('202'));

      setCurrentDeviceMemberId('101');
      storage.setItem(DEVICE_OWNER_STORAGE_KEY, '101');
      assert.equal(loadStoredEconomyState().iBalance, 333);
      assert.equal(storage.getRaw(ECONOMY_STORAGE_KEY), null);
      assert.equal(storage.getRaw(getEconomyStorageKeyForOwner('202')), rawB);

      // Re-populating the old single slot is ignored once the member slot exists.
      storage.setItem(
        ECONOMY_STORAGE_KEY,
        JSON.stringify({ ...createInitialEconomyState(), ownerId: '101', iBalance: 999 })
      );
      assert.equal(loadStoredEconomyState().iBalance, 333);
    });
  });
});

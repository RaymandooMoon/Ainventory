import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  DEFAULT_CATEGORY_PRICE_BENCHMARKS,
  INVENTORY_GRADE_TOKENS,
  computeGarmentInventoryGrade,
  resolveBenchmarkCategoryKey,
  resolveBrandHeritageTier,
  resolveCategoryPricePercentileBand,
} from '../../src/shared/inventoryRarityEngine.js';
import {
  ATELIER_TITLES,
  LEVEL_UP_REWARD_I,
  SKILL_RESPEC_COST_I,
  SKILL_TREE_BRANCHES,
  SKILL_TREE_NODES,
  canAllocateSkill,
  computeActiveSkillPerks,
  computeLevelFromXp,
  xpRequiredForLevel,
} from '../../src/shared/progressionEngine.js';
import {
  CAPTURE_CHECK_UNAVAILABLE_CODE,
  CAPTURE_CHECK_UNAVAILABLE_ERROR_EN,
  CAPTURE_CHECK_UNAVAILABLE_ERROR_KO,
  computeFrameDivergenceScore,
  getMotionPromptSpec,
  isVirtualCameraLabel,
  normalizeMotionMatch,
  signPossessionProofToken,
  verifyPossessionProofToken,
} from '../../server/possessionProofService.js';
import { createGeminiAntiSpoofChecker } from '../../server/possessionAntiSpoofService.js';
import {
  CAPTURE_CHECK_UNAVAILABLE_CODE as CLIENT_CAPTURE_CHECK_UNAVAILABLE_CODE,
  CAPTURE_CHECK_UNAVAILABLE_COPY,
} from '../../src/components/common/aiConsentCopy.ts';

describe('[UPM-CLOSET-07] Inflation-Proof Diablo II Inventory Rarity Engine', () => {
  it('resolves S/A/B brand heritage tiers across English and Korean aliases', () => {
    assert.equal(resolveBrandHeritageTier('Hermès'), 'S');
    assert.equal(resolveBrandHeritageTier('샤넬'), 'S');
    assert.equal(resolveBrandHeritageTier('로로피아나'), 'S');
    assert.equal(resolveBrandHeritageTier('The Row'), 'S');

    assert.equal(resolveBrandHeritageTier('Acne Studios'), 'A');
    assert.equal(resolveBrandHeritageTier('아워레가시'), 'A');
    assert.equal(resolveBrandHeritageTier('우영미'), 'A');

    assert.equal(resolveBrandHeritageTier('Uniqlo'), 'B');
    assert.equal(resolveBrandHeritageTier('무신사 스탠다드'), 'B');
    assert.equal(resolveBrandHeritageTier(''), 'B');
  });

  it('stays completely inflation-proof when category benchmarks scale 2x with market prices', () => {
    const baseCategory = resolveBenchmarkCategoryKey({ category: 'outer', subcategory: 'coat' });
    assert.equal(baseCategory, 'outer');

    // Today: coat at 2,000,000 KRW is >= P95 (1,800,000)
    assert.equal(
      resolveCategoryPricePercentileBand('outer', 2_000_000, DEFAULT_CATEGORY_PRICE_BENCHMARKS),
      'p95'
    );

    // 10 years later under 2x inflation: benchmark doubles, so 2,000,000 KRW is only P75, while 4,000,000 KRW is P95
    const inflatedBenchmarks = {
      ...DEFAULT_CATEGORY_PRICE_BENCHMARKS,
      outer: {
        p50: DEFAULT_CATEGORY_PRICE_BENCHMARKS.outer.p50 * 2,
        p75: DEFAULT_CATEGORY_PRICE_BENCHMARKS.outer.p75 * 2,
        p95: DEFAULT_CATEGORY_PRICE_BENCHMARKS.outer.p95 * 2,
      },
    };
    assert.equal(
      resolveCategoryPricePercentileBand('outer', 2_000_000, inflatedBenchmarks),
      'p75'
    );
    assert.equal(
      resolveCategoryPricePercentileBand('outer', 4_000_000, inflatedBenchmarks),
      'p95'
    );
  });

  it('marks unverified luxury items as Unidentified (미감정) instead of granting false Unique gold', () => {
    const unverifiedHermes = {
      id: 1,
      brand: 'Hermes',
      category: 'accessory',
      subcategory: 'bag',
      price: 12_000_000,
      possession_verified: 0,
      authenticity_status: 'none',
    };
    const grade = computeGarmentInventoryGrade(unverifiedHermes, [unverifiedHermes]);
    assert.equal(grade.tier, 'normal');
    assert.equal(grade.potentialTier, 'unique');
    assert.equal(grade.isUnidentified, true);

    // After Live Camera Physical Possession only -> Magic (blue), still Unidentified for authenticity
    const possessionOnly = { ...unverifiedHermes, possession_verified: 1 };
    const magicGrade = computeGarmentInventoryGrade(possessionOnly, [possessionOnly]);
    assert.equal(magicGrade.tier, 'magic');
    assert.equal(magicGrade.isUnidentified, true);
    assert.equal(magicGrade.tokens.key, 'magic');

    // After Authenticity Guard verification -> Unique (gold), Unidentified cleared
    const authenticated = {
      ...possessionOnly,
      authenticity_status: 'authentic',
    };
    const uniqueGrade = computeGarmentInventoryGrade(authenticated, [authenticated]);
    assert.equal(uniqueGrade.tier, 'unique');
    assert.equal(uniqueGrade.isUnidentified, false);
    assert.equal(uniqueGrade.tokens.labelEn, 'Unique · Haute Authentic');
  });

  it('activates Set (Emerald) for 2+ authenticated garments of the same brand and Crafted / Runeword on mastery', () => {
    const jacket = {
      id: 10,
      brand: 'Lemaire',
      category: 'outer',
      subcategory: 'jacket',
      price: 1_100_000,
      possession_verified: 1,
      authenticity_status: 'authentic',
      wear_count: 4,
    };
    const trousers = {
      id: 11,
      brand: '르메르',
      category: 'bottom',
      subcategory: 'slacks',
      price: 680_000,
      possession_verified: 1,
      authenticity_status: 'authentic',
      wear_count: 5,
    };

    // Single authenticated A-tier item -> Rare (gold-amber)
    const soloRare = computeGarmentInventoryGrade(jacket, [jacket]);
    assert.equal(soloRare.tier, 'rare');

    // Together with same-brand item (even KO alias '르메르') -> Set (emerald)
    const setGrade = computeGarmentInventoryGrade(jacket, [jacket, trousers]);
    assert.equal(setGrade.tier, 'set');
    assert.equal(setGrade.setOwnedCount, 2);

    // With official_locked + 20+ wears (mastery) + custom rune inscription -> Crafted / Runeword (copper-orange)
    const wornMaster = {
      ...jacket,
      official_locked: 1,
      wear_count: 32,
      custom_rune_note: '2026 서울 아틀리에 시그니처',
    };
    const crafted = computeGarmentInventoryGrade(wornMaster, [wornMaster]);
    assert.equal(crafted.tier, 'crafted');
    assert.equal(crafted.hasMastery, true);
    assert.equal(INVENTORY_GRADE_TOKENS.crafted.cssClass, 'inv-grade-crafted');
  });
});

describe('[UPM-CLOSET-08] Atelier Mastery Level-Up & 3-Branch Skill Tree Engine', () => {
  it('computes monotonic XP curve, level thresholds, and skill points cleanly', () => {
    assert.equal(xpRequiredForLevel(1), 0);
    assert.ok(xpRequiredForLevel(2) > xpRequiredForLevel(1));
    assert.ok(xpRequiredForLevel(10) > xpRequiredForLevel(5));
    assert.ok(xpRequiredForLevel(99) > xpRequiredForLevel(50));

    const lv1 = computeLevelFromXp(0);
    assert.equal(lv1.level, 1);
    assert.equal(lv1.totalSkillPoints, 1);

    const lv2Xp = xpRequiredForLevel(2);
    const lv2 = computeLevelFromXp(lv2Xp);
    assert.equal(lv2.level, 2);
    assert.equal(lv2.totalSkillPoints, 2);

    const lv15Xp = xpRequiredForLevel(15);
    const lv15 = computeLevelFromXp(lv15Xp);
    assert.equal(lv15.level, 15);
    assert.equal(lv15.totalSkillPoints, 15);
    assert.equal(SKILL_TREE_BRANCHES.length, 3);
    assert.equal(SKILL_TREE_NODES.length, 12);
    assert.ok(ATELIER_TITLES.length >= 5);
    assert.equal(SKILL_RESPEC_COST_I, 50);
    assert.equal(LEVEL_UP_REWARD_I, 15);
  });

  it('enforces level requirements, skill point budget, and tier prerequisites', () => {
    // Tier 1 fails when 0 skill points remain
    const noSp = canAllocateSkill({
      level: 1,
      totalSkillPoints: 0,
      allocations: {},
      skillId: 'archivist_tactile_proof',
    });
    assert.equal(noSp.ok, false);

    // Tier 1 succeeds at Lv.1 with 1 starter SP
    const okT1 = canAllocateSkill({
      level: 1,
      totalSkillPoints: 1,
      allocations: {},
      skillId: 'archivist_tactile_proof',
    });
    assert.equal(okT1.ok, true);

    // Tier 2 fails without Tier 1 prerequisite even at Lv.10
    const missingPrereq = canAllocateSkill({
      level: 10,
      totalSkillPoints: 10,
      allocations: {},
      skillId: 'archivist_set_resonance',
    });
    assert.equal(missingPrereq.ok, false);
    assert.equal(missingPrereq.code, 'PREREQUISITE_MISSING');

    // Tier 2 succeeds once Tier 1 is unlocked
    const okT2 = canAllocateSkill({
      level: 10,
      totalSkillPoints: 10,
      allocations: { archivist_tactile_proof: 1 },
      skillId: 'archivist_set_resonance',
    });
    assert.equal(okT2.ok, true);

    const perks = computeActiveSkillPerks({
      archivist_tactile_proof: 1,
      archivist_set_resonance: 1,
      economist_cpw_insight: 1,
    });
    assert.equal(perks.tactileProof, true);
    assert.equal(perks.possessionXpMultiplier, 1.25);
    assert.equal(perks.setResonance, true);
    assert.equal(perks.cpwInsight, true);
    assert.equal(perks.runewordForging, false);
  });

  it('removes unimplemented reward promises in both Korean and English skill descriptions', () => {
    const removedKoAndEn = [
      '+30 i',
      '2배',
      'Doubles',
      'S/S+',
      '드로우',
      'free draw',
      '페르소나',
      'personas',
      '사파이어',
      'sapphire',
      '아키비스트 스펙 카드',
      'resale spec cards',
      '본전 회수',
      'break-even',
      '계절 보관 알림',
      'care alerts',
      '통계 리포트 내보내기',
      'archive reports',
      '전용 360°',
      'signature 360°',
      '프리셋 슬롯',
      'outfit presets',
      '중복 구매',
      'duplicate',
    ];
    for (const node of SKILL_TREE_NODES) {
      const combined = `${node.descKo}\n${node.descEn}`;
      for (const phrase of removedKoAndEn) {
        assert.equal(
          combined.toLowerCase().includes(phrase.toLowerCase()),
          false,
          `Removed promise "${phrase}" still present in ${node.id}: ${combined}`
        );
      }
      assert.equal(combined.includes('—'), false, `Em dash found in ${node.id}`);
    }

    const noEffectIds = [
      'curator_palette_eye',
      'curator_weather_oracle',
      'curator_runway_muse',
      'economist_cpw_insight',
      'economist_impulse_shield',
      'economist_fabric_alchemist',
      'economist_vault_patron',
    ];
    for (const id of noEffectIds) {
      const node = SKILL_TREE_NODES.find((n) => n.id === id);
      assert.ok(node, `Missing node ${id}`);
      assert.match(node.descKo, /추가 보너스는 없어요/);
      assert.match(node.descEn, /no bonus/i);
    }

    const byId = Object.fromEntries(SKILL_TREE_NODES.map((n) => [n.id, n]));
    assert.match(byId.curator_ai_synergy.descKo, /20개/);
    assert.match(byId.curator_ai_synergy.descEn, /\+20/);
    assert.match(byId.archivist_tactile_proof.descKo, /25%/);
    assert.match(byId.archivist_tactile_proof.descEn, /25%/);
    assert.match(byId.archivist_set_resonance.descKo, /브랜드.*3벌.*더 높은 등급/);
    assert.match(byId.archivist_set_resonance.descEn, /with a brand.*at least 3.*same mood.*counting that piece.*higher grade/i);
    assert.match(byId.archivist_master_appraiser.descKo, /20%/);
    assert.match(byId.archivist_master_appraiser.descEn, /20%/);
    assert.match(byId.archivist_runeword_forging.descKo, /공식 실측.*20회.*365일.*Crafted.*정품 인증과 이 스킬만/);
    assert.match(
      byId.archivist_runeword_forging.descEn,
      /officially measured.*20 times.*365 days.*only authentication and this skill/i
    );
    assert.match(byId.economist_impulse_shield.descKo, /배지/);
    assert.match(byId.economist_impulse_shield.descEn, /badge/i);
    assert.doesNotMatch(byId.economist_impulse_shield.descKo, /중복/);
    assert.doesNotMatch(byId.economist_impulse_shield.descEn, /duplicate|avoid/i);
  });
});

describe('[UPM-CLOSET-07] Proof of Physical Possession Cryptographic & Spoof Guard Primitives', () => {
  it('blocks known virtual camera device labels while allowing genuine hardware cameras', () => {
    assert.equal(isVirtualCameraLabel('OBS Virtual Camera'), true);
    assert.equal(isVirtualCameraLabel('Snap Camera'), true);
    assert.equal(isVirtualCameraLabel('ManyCam Virtual Webcam'), true);
    assert.equal(isVirtualCameraLabel('Back Triple Camera'), false);
    assert.equal(isVirtualCameraLabel('FaceTime HD Camera'), false);
  });

  it('detects identical static frames (0 divergence) vs genuine multi-frame live camera captures', () => {
    const frameA = Buffer.alloc(1024, 0x20);
    const frameSame = Buffer.alloc(1024, 0x20);
    const frameMoved = Buffer.alloc(1024, 0xc8);

    assert.equal(computeFrameDivergenceScore(frameA, frameSame), 0);
    assert.ok(computeFrameDivergenceScore(frameA, frameMoved) > 0.1);
  });

  it('signs and verifies single-use pop1 tokens and rejects tampering or expiry', () => {
    const testEnv = { POSSESSION_PROOF_SECRET: ['test', 'possession', 'hmac', 'unit'].join('_') };
    const now = Date.now();
    const token = signPossessionProofToken(
      {
        challengeId: 'ch-123',
        userId: 7,
        purpose: 'possession_verify',
        garmentId: 42,
        imageSha256: 'abc123',
        exp: now + 60_000,
      },
      testEnv
    );

    const decoded = verifyPossessionProofToken(token, testEnv);
    assert.ok(decoded);
    assert.equal(decoded.challengeId, 'ch-123');
    assert.equal(decoded.userId, 7);
    assert.equal(decoded.garmentId, 42);

    // Tampered token must fail
    assert.equal(verifyPossessionProofToken(`${token.slice(0, -4)}ffff`, testEnv), null);

    // Expired token must fail
    const expired = signPossessionProofToken(
      {
        challengeId: 'ch-old',
        userId: 7,
        purpose: 'closet_register',
        exp: now - 1000,
      },
      testEnv
    );
    assert.equal(verifyPossessionProofToken(expired, testEnv), null);
  });
});

describe('Live camera prompt wrapping and AtelierMasterySheet English messages', () => {
  const repoRoot = path.resolve(import.meta.dirname, '..', '..');

  it('allows .live-cam-prompt-pill to wrap within the viewport width on narrow screens', () => {
    const css = fs.readFileSync(path.join(repoRoot, 'src/styles/inventoryRarity.css'), 'utf8');
    const blockMatch = css.match(/\.live-cam-prompt-pill\s*\{([^}]*)\}/);
    assert.ok(blockMatch);
    const block = blockMatch[1];
    assert.match(block, /max-width:\s*calc\(100% - 32px\);/);
    assert.match(block, /width:\s*max-content;/);
    assert.match(block, /white-space:\s*normal;/);
    assert.doesNotMatch(block, /white-space:\s*nowrap;/);
  });

  it('builds English lock reasons from node data and hides Korean server errors in English mode', () => {
    const src = fs.readFileSync(
      path.join(repoRoot, 'src/components/progression/AtelierMasterySheet.tsx'),
      'utf8'
    );
    assert.match(src, /function resolveNodeLockReason\(/);
    assert.match(src, /Not enough skill points\./);
    assert.match(src, /Reach Lv\.\$\{node\.minLevel\} to unlock\./);
    assert.match(src, /Unlock \$\{reqNode\?\.nameEn \|\| node\.requires\} first\./);
    assert.match(src, /resolveNodeLockReason\(selectedNode, progression, isEn\)/);
    assert.match(src, /function resolveSkillErrorMessage\(/);
    assert.match(src, /if \(isEn && HANGUL_RE\.test\(trimmed\)\) return fallbackEn;/);
    assert.match(src, /resolveSkillErrorMessage\(\s*res\.error,\s*isEn,\s*'Could not unlock skill\.'/);
    assert.match(src, /resolveSkillErrorMessage\(\s*res\.error,\s*isEn,\s*'Could not reset skills\.'/);
  });

  it('Decision 9: fails closed on no key, error, timeout, bad JSON, keeps copy aligned, and keeps retry frames in LivePossessionCamera', async () => {
    assert.equal(CLIENT_CAPTURE_CHECK_UNAVAILABLE_CODE, CAPTURE_CHECK_UNAVAILABLE_CODE);
    assert.equal(CAPTURE_CHECK_UNAVAILABLE_COPY.ko, CAPTURE_CHECK_UNAVAILABLE_ERROR_KO);
    assert.equal(CAPTURE_CHECK_UNAVAILABLE_COPY.en, CAPTURE_CHECK_UNAVAILABLE_ERROR_EN);

    const frameA = { mime: 'image/jpeg', buffer: Buffer.alloc(128, 0x10) };
    const frameB = { mime: 'image/jpeg', buffer: Buffer.alloc(128, 0x80) };
    const consentedDb = {
      prepare: () => ({
        get: async () => ({ ai_processing_consent_at: '2026-12-26T00:00:00.000Z' }),
      }),
    };
    const secretFragment = 'SYNTHETIC-BASE64-SECRET-FRAGMENT';
    const warnLines: string[] = [];
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warnLines.push(args.map((a) => String(a)).join(' '));
    };

    try {
      const noKey = createGeminiAntiSpoofChecker({ env: { NODE_ENV: 'production' }, db: consentedDb });
      const noKeyRes = await noKey({ frameA, frameB, divergence: 0.2, userId: 42 });
      assert.equal(noKeyRes.unavailable, true);
      assert.equal(noKeyRes.code, CAPTURE_CHECK_UNAVAILABLE_CODE);

      const envWithKey = { NODE_ENV: 'production', GEMINI_API_KEY: 'unit-test-key-placeholder' };
      const errChecker = createGeminiAntiSpoofChecker({
        env: envWithKey,
        db: consentedDb,
        fetchImpl: async () => {
          throw new Error(`boom ${secretFragment} user@example.com`);
        },
      });
      const errRes = await errChecker({ frameA, frameB, divergence: 0.2, userId: 42 });
      assert.equal(errRes.unavailable, true);
      assert.equal(errRes.reason, 'vision_error');

      const timeoutChecker = createGeminiAntiSpoofChecker({
        env: envWithKey,
        db: consentedDb,
        fetchImpl: async () => {
          throw new DOMException('timed out', 'TimeoutError');
        },
      });
      const timeoutRes = await timeoutChecker({ frameA, frameB, divergence: 0.2, userId: 42 });
      assert.equal(timeoutRes.unavailable, true);
      assert.equal(timeoutRes.reason, 'vision_timeout');

      const badJsonChecker = createGeminiAntiSpoofChecker({
        env: envWithKey,
        db: consentedDb,
        fetchImpl: async () =>
          new Response('{broken', { status: 200, headers: { 'Content-Type': 'application/json' } }),
      });
      const badJsonRes = await badJsonChecker({ frameA, frameB, divergence: 0.2, userId: 42 });
      assert.equal(badJsonRes.unavailable, true);
      assert.equal(badJsonRes.reason, 'invalid_json_response');

      const okChecker = createGeminiAntiSpoofChecker({
        env: envWithKey,
        db: consentedDb,
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [{ text: JSON.stringify({ isSpoof: false, reason: 'ok', confidence: 92, signals: [] }) }],
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          ),
      });
      const okRes = await okChecker({ frameA, frameB, divergence: 0.2, userId: 42 });
      assert.equal(okRes.unavailable, undefined);
      assert.equal(okRes.isSpoof, false);

      const joinedLogs = warnLines.join(' ');
      assert.equal(joinedLogs.includes(secretFragment), false);
      assert.equal(joinedLogs.includes('user@example.com'), false);
    } finally {
      console.warn = origWarn;
    }

    const camSrc = fs.readFileSync(
      path.join(repoRoot, 'src/components/camera/LivePossessionCamera.tsx'),
      'utf8'
    );
    assert.match(camSrc, /data-live-camera-pending-frames="true"/);
    assert.match(camSrc, /data-live-camera-unavailable-notice=\{checkUnavailable \? 'true' : undefined\}/);
    assert.match(camSrc, /data-live-camera-retry="true"/);
    assert.match(camSrc, /isCaptureSessionValid\(sessionExpiresAt\)/);

    const guardSrc = fs.readFileSync(
      path.join(repoRoot, 'src/components/authenticity/AuthenticityGuardModal.tsx'),
      'utf8'
    );
    assert.doesNotMatch(guardSrc, /credits\.remaining.*totalAllowance|credits\?\.remaining.*totalAllowance/);
  });

  it('checks requested motion in dual-frame vision prompt and normalizes motion_match values', async () => {
    assert.equal(normalizeMotionMatch('yes'), 'yes');
    assert.equal(normalizeMotionMatch('no'), 'no');
    assert.equal(normalizeMotionMatch('unclear'), 'unclear');
    assert.equal(normalizeMotionMatch('maybe'), 'unclear');
    assert.equal(normalizeMotionMatch('NO'), 'unclear');
    assert.equal(normalizeMotionMatch(true), 'unclear');
    assert.equal(normalizeMotionMatch(null), 'unclear');
    assert.equal(normalizeMotionMatch(undefined), 'unclear');
    assert.equal(getMotionPromptSpec('tilt_left'), 'tilt the garment slightly to the left');
    assert.equal(getMotionPromptSpec('tilt_right'), 'tilt the garment slightly to the right');
    assert.equal(getMotionPromptSpec('move_closer'), 'move the camera slightly closer to the garment');
    assert.equal(getMotionPromptSpec('zoom_in_slightly'), null);
    assert.equal(getMotionPromptSpec('angle_shift'), null);
    assert.equal(getMotionPromptSpec('toString'), null);

    const frameA = { mime: 'image/jpeg', buffer: Buffer.alloc(128, 0x12) };
    const frameB = { mime: 'image/jpeg', buffer: Buffer.alloc(128, 0x94) };
    const consentedDb = {
      prepare: () => ({
        get: async () => ({ ai_processing_consent_at: '2026-12-26T00:00:00.000Z' }),
      }),
    };
    const envWithKey = { NODE_ENV: 'production', GEMINI_API_KEY: 'unit-test-key-placeholder' };

    const makeChecker = (payload: Record<string, unknown>, onPrompt?: (text: string) => void) =>
      createGeminiAntiSpoofChecker({
        env: envWithKey,
        db: consentedDb,
        fetchImpl: async (_url, init) => {
          const parsedBody = JSON.parse(String(init?.body || '{}')) as {
            contents?: Array<{ parts?: Array<{ text?: string }> }>;
          };
          const promptText = parsedBody.contents?.[0]?.parts?.[0]?.text || '';
          onPrompt?.(promptText);
          return new Response(
            JSON.stringify({
              candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        },
      });

    let capturedPrompt = '';
    const yesRes = await makeChecker(
      { isSpoof: false, reason: 'ok', confidence: 90, signals: [], motion_match: 'yes' },
      (text) => {
        capturedPrompt = text;
      }
    )({ frameA, frameB, divergence: 0.2, expectedMotionCode: 'tilt_left', userId: 7 });
    assert.match(capturedPrompt, /tilt the garment slightly to the left/);
    assert.match(capturedPrompt, /motion_match/);
    assert.equal(yesRes.isSpoof, false);
    assert.equal(yesRes.motion_match, 'yes');
    assert.deepEqual(yesRes.signals, []);

    const noRes = await makeChecker({
      isSpoof: false,
      reason: 'ok',
      confidence: 88,
      signals: ['s1', 's2', 's3', 's4', 's5', 's6'],
      motion_match: 'no',
    })({ frameA, frameB, divergence: 0.2, expectedMotionCode: 'move_closer', userId: 7 });
    assert.equal(noRes.isSpoof, false);
    assert.equal(noRes.motion_match, 'no');
    assert.ok(noRes.signals.includes('motion_not_seen'));

    const unclearRes = await makeChecker({
      isSpoof: false,
      reason: 'ok',
      confidence: 85,
      signals: [],
      motion_match: 'unclear',
    })({ frameA, frameB, divergence: 0.2, expectedMotionCode: 'tilt_right', userId: 7 });
    assert.equal(unclearRes.isSpoof, false);
    assert.equal(unclearRes.motion_match, 'unclear');
    assert.deepEqual(unclearRes.signals, ['motion_unclear']);

    const invalidCases: Array<unknown> = ['sideways', 42, false, null, 'YES'];
    for (const badValue of invalidCases) {
      const badRes = await makeChecker({
        isSpoof: false,
        reason: 'ok',
        confidence: 80,
        signals: ['s1', 's2', 's3', 's4', 's5', 's6'],
        motion_match: badValue,
      })({ frameA, frameB, divergence: 0.2, expectedMotionCode: 'tilt_left', userId: 7 });
      assert.equal(badRes.isSpoof, false);
      assert.equal(badRes.motion_match, 'unclear');
      assert.ok(badRes.signals.includes('motion_unclear'));
    }

    let promptWithoutMotion = '';
    const withoutMotionRes = await makeChecker(
      { isSpoof: false, reason: 'ok', confidence: 92, signals: [], motion_match: 'no' },
      (text) => {
        promptWithoutMotion = text;
      }
    )({ frameA, frameB, divergence: 0.2, userId: 7 });
    assert.equal(promptWithoutMotion.includes('Requested motion'), false);
    assert.equal(promptWithoutMotion.includes('motion_match'), false);
    assert.deepEqual(withoutMotionRes, {
      isSpoof: false,
      reason: null,
      confidence: 92,
      signals: [],
    });

    const noKeyChecker = createGeminiAntiSpoofChecker({
      env: { NODE_ENV: 'production' },
      db: consentedDb,
    });
    const noKeyRes = await noKeyChecker({
      frameA,
      frameB,
      divergence: 0.2,
      expectedMotionCode: 'tilt_left',
      userId: 7,
    });
    assert.equal(noKeyRes.unavailable, true);
    assert.equal(noKeyRes.code, CAPTURE_CHECK_UNAVAILABLE_CODE);
  });
});

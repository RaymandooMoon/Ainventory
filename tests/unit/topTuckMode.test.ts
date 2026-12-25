import assert from 'node:assert/strict';
import test from 'node:test';
import {
  TOP_TUCK_MODES,
  TOP_TUCK_OPTIONS,
  buildTopTuckPromptDirectives,
  getTopTuckOptionMeta,
  isTopTuckEligible,
  normalizeTopTuckMode,
  resolveEffectiveTopTuckMode,
  resolveTopTuckHashToken,
} from '../../src/shared/topTuckMode.js';
import { computeOutfitComboId } from '../../src/services/vton2DService.ts';
import {
  buildCompositeLookParts,
  computeVtonHashes,
  normalizeVtonProfile,
} from '../../server/vtonService.js';

const SHIRT_ITEM = {
  id: 101,
  name: '화이트 옥스퍼드 셔츠',
  category: 'top',
  subcategory: 'shirt',
  color_name: '화이트',
  colorName: 'white',
  color_hex: '#F8F8F8',
  colorHex: '#F8F8F8',
  fabric: 'cotton',
  image_url: '/seed/shirt-white.png',
};

const SLACKS_ITEM = {
  id: 202,
  name: '차콜 울 슬랙스',
  category: 'bottom',
  subcategory: 'slacks',
  color_name: '차콜',
  colorName: 'charcoal grey',
  color_hex: '#4A4D52',
  colorHex: '#4A4D52',
  fabric: 'wool',
  image_url: '/seed/slacks-grey.png',
};

const DRESS_ITEM = {
  id: 303,
  name: '블랙 미디 원피스',
  category: 'onepiece',
  subcategory: 'dress',
  color_name: '블랙',
  colorName: 'black',
  color_hex: '#1D1D1F',
  colorHex: '#1D1D1F',
  fabric: 'crepe',
  image_url: '/seed/dress-black.png',
};

test('normalizeTopTuckMode handles canonical keys, aliases, and invalid fallbacks', () => {
  assert.deepEqual([...TOP_TUCK_MODES], ['auto', 'tuck_out', 'tuck_in']);
  assert.equal(normalizeTopTuckMode('tuck_out'), 'tuck_out');
  assert.equal(normalizeTopTuckMode('untucked'), 'tuck_out');
  assert.equal(normalizeTopTuckMode('OUT'), 'tuck_out');
  assert.equal(normalizeTopTuckMode('tuck_in'), 'tuck_in');
  assert.equal(normalizeTopTuckMode('tucked'), 'tuck_in');
  assert.equal(normalizeTopTuckMode('IN'), 'tuck_in');
  assert.equal(normalizeTopTuckMode('auto'), 'auto');
  assert.equal(normalizeTopTuckMode(''), 'auto');
  assert.equal(normalizeTopTuckMode(undefined), 'auto');
  assert.equal(normalizeTopTuckMode('unknown_mode'), 'auto');
});

test('isTopTuckEligible and resolveEffectiveTopTuckMode enforce outfit eligibility rules', () => {
  const topAndBottom = { top: SHIRT_ITEM, bottom: SLACKS_ITEM };
  assert.equal(isTopTuckEligible(topAndBottom), true);
  assert.equal(isTopTuckEligible({ top_mid: SHIRT_ITEM, bottom: SLACKS_ITEM }), true);
  assert.equal(isTopTuckEligible({ top: SHIRT_ITEM }), false);
  assert.equal(isTopTuckEligible({ bottom: SLACKS_ITEM }), false);
  assert.equal(isTopTuckEligible({ ...topAndBottom, onepiece: DRESS_ITEM }), false);
  assert.equal(isTopTuckEligible(topAndBottom, { saggingFit: true }), false);

  assert.equal(resolveEffectiveTopTuckMode('tuck_out', topAndBottom), 'tuck_out');
  assert.equal(resolveEffectiveTopTuckMode('tuck_in', topAndBottom, { saggingFit: true }), 'auto');
  assert.equal(resolveEffectiveTopTuckMode('tuck_out', { top: SHIRT_ITEM }), 'auto');
  assert.equal(resolveTopTuckHashToken('auto', topAndBottom), '');
  assert.equal(resolveTopTuckHashToken('tuck_out', topAndBottom), 'tuck_out');
  assert.equal(resolveTopTuckHashToken('tuck_in', topAndBottom), 'tuck_in');
});

test('computeOutfitComboId keeps auto hash 100% backward-compatible and separates tuck_out vs tuck_in', () => {
  const slots = { top: SHIRT_ITEM, bottom: SLACKS_ITEM };
  const legacy = computeOutfitComboId(slots, 'right', { saggingFit: false });
  const autoMode = computeOutfitComboId(slots, 'right', {
    saggingFit: false,
    topTuckMode: 'auto',
  });
  const untucked = computeOutfitComboId(slots, 'right', {
    saggingFit: false,
    topTuckMode: 'tuck_out',
  });
  const tuckedIn = computeOutfitComboId(slots, 'right', {
    saggingFit: false,
    topTuckMode: 'tuck_in',
  });

  assert.equal(autoMode.outfitComboId, legacy.outfitComboId);
  assert.notEqual(untucked.outfitComboId, legacy.outfitComboId);
  assert.notEqual(tuckedIn.outfitComboId, legacy.outfitComboId);
  assert.notEqual(untucked.outfitComboId, tuckedIn.outfitComboId);

  // Ineligible outfit (missing bottom) ignores topTuckMode so hashes stay stable
  const topOnlyAuto = computeOutfitComboId({ top: SHIRT_ITEM }, 'right', { topTuckMode: 'auto' });
  const topOnlyOut = computeOutfitComboId({ top: SHIRT_ITEM }, 'right', {
    topTuckMode: 'tuck_out',
  });
  assert.equal(topOnlyOut.outfitComboId, topOnlyAuto.outfitComboId);
});

test('server computeVtonHashes preserves auto hash compatibility and distinguishes tuck_out vs tuck_in', () => {
  const resolvedSlots = {
    top: { ...SHIRT_ITEM, slot: 'top', imageDigest: 'dig-shirt' },
    bottom: { ...SLACKS_ITEM, slot: 'bottom', imageDigest: 'dig-slacks' },
  };
  const baseProfile = normalizeVtonProfile({ gender: 'male', heightCm: 176, weightKg: 70 });
  const autoProfile = normalizeVtonProfile(
    { gender: 'male', heightCm: 176, weightKg: 70 },
    null,
    { topTuckMode: 'auto' }
  );
  const outProfile = normalizeVtonProfile(
    { gender: 'male', heightCm: 176, weightKg: 70 },
    null,
    { topTuckMode: 'tuck_out' }
  );
  const inProfile = normalizeVtonProfile(
    { gender: 'male', heightCm: 176, weightKg: 70 },
    null,
    { topTuckMode: 'tuck_in' }
  );

  const hBase = computeVtonHashes(baseProfile, resolvedSlots);
  const hAuto = computeVtonHashes(autoProfile, resolvedSlots);
  const hOut = computeVtonHashes(outProfile, resolvedSlots);
  const hIn = computeVtonHashes(inProfile, resolvedSlots);

  assert.equal(hAuto.comboHash, hBase.comboHash);
  assert.notEqual(hOut.comboHash, hBase.comboHash);
  assert.notEqual(hIn.comboHash, hBase.comboHash);
  assert.notEqual(hOut.comboHash, hIn.comboHash);

  // Sagging fit overrides topTuckMode so tuck_in does not fork sagging hash
  const sagAuto = computeVtonHashes(
    normalizeVtonProfile({ gender: 'male' }, null, { saggingFit: true, topTuckMode: 'auto' }),
    resolvedSlots
  );
  const sagIn = computeVtonHashes(
    normalizeVtonProfile({ gender: 'male' }, null, { saggingFit: true, topTuckMode: 'tuck_in' }),
    resolvedSlots
  );
  assert.equal(sagIn.comboHash, sagAuto.comboHash);
});

test('buildTopTuckPromptDirectives and server buildCompositeLookParts inject mandatory untucked/tucked cues', () => {
  const resolvedSlots = {
    top: { ...SHIRT_ITEM, slot: 'top', garmentDetails: {}, packshot: null },
    bottom: { ...SLACKS_ITEM, slot: 'bottom', garmentDetails: {}, packshot: null },
  };

  const outDirectives = buildTopTuckPromptDirectives('tuck_out', { slots: resolvedSlots });
  assert.ok(outDirectives);
  assert.equal(outDirectives.mode, 'tuck_out');
  assert.match(outDirectives.globalRule, /MANDATORY UNTUCKED TOP STYLING/);
  assert.match(outDirectives.topPlacementCue, /100% UNTUCKED OUTSIDE/);
  assert.match(outDirectives.bottomPlacementCue, /WAISTBAND COVERED BY UNTUCKED TOP/);

  const inDirectives = buildTopTuckPromptDirectives('tuck_in', { slots: resolvedSlots });
  assert.ok(inDirectives);
  assert.equal(inDirectives.mode, 'tuck_in');
  assert.match(inDirectives.globalRule, /MANDATORY TUCKED-IN TOP STYLING/);
  assert.match(inDirectives.topPlacementCue, /100% TUCKED INSIDE/);

  assert.equal(buildTopTuckPromptDirectives('auto', { slots: resolvedSlots }), null);

  // Garment-level garmentDetails.tuck_in fallback in auto mode
  const detailHintDirectives = buildTopTuckPromptDirectives('auto', {
    slots: {
      top: { ...resolvedSlots.top, garmentDetails: { tuck_in: 'tuck_out' } },
      bottom: resolvedSlots.bottom,
    },
  });
  assert.equal(detailHintDirectives?.mode, 'tuck_out');

  // Verify actual server Gemini prompt parts include untucked rule + master-anchor angle lock
  const profileUntucked = normalizeVtonProfile(
    { gender: 'male', heightCm: 176, weightKg: 70 },
    null,
    { viewAngleDeg: 180, topTuckMode: 'tuck_out' }
  );
  profileUntucked.masterAnchorPart = { mimeType: 'image/png', base64Data: 'AAAA' };
  const parts = buildCompositeLookParts(profileUntucked, resolvedSlots);
  const fullText = parts
    .filter((p) => typeof p?.text === 'string')
    .map((p) => p.text)
    .join('\n');
  assert.match(fullText, /MANDATORY UNTUCKED TOP STYLING/);
  assert.match(fullText, /UNTUCKED TOP CONTINUITY LOCK/);
  assert.match(fullText, /WORN 100% UNTUCKED OUTSIDE THE BOTTOMS/);
  assert.match(fullText, /WAISTBAND COVERED BY UNTUCKED TOP/);
});

test('TOP_TUCK_OPTIONS bilingual copy stays concise and human-natural', () => {
  assert.equal(TOP_TUCK_OPTIONS.length, 3);
  for (const mode of TOP_TUCK_MODES) {
    const meta = getTopTuckOptionMeta(mode);
    assert.ok(meta.labelKo.length > 0 && meta.labelEn.length > 0);
    assert.ok(meta.descKo.length > 0 && meta.descEn.length > 0);
    assert.doesNotMatch(meta.descKo, /누끼|—|→/);
    assert.doesNotMatch(meta.descEn, /—|→/);
  }
});

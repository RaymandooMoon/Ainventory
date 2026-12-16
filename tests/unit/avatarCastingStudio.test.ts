// [UPM-HQ-06][UPM-OPS-06] Phase 0 Avatar Casting Studio (up to 3 desk slots + existing 3 pre-selected)
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultInvtryOfficePack } from '../../src/office-platform/defaultInvtryPack.ts';
import { validateOfficePackManifest } from '../../src/office-platform/officePackSchema.ts';
import {
  CREW_CATALOG_ITEMS,
  MAX_OFFICE_DESK_SLOTS,
  addNextCastingSlot,
  applyExecutiveCastingToPack,
  buildInitialExecutiveSlots,
  buildInitialMooncrewSlots,
  computeCastingDiff,
  describeCastingCommitError,
  hasUncommittedCastingChanges,
  mergeCommittedCastingSlots,
  removeDraftCastingSlot,
  resolveCastingSpriteUrl,
  updateCastingSlot,
} from '../../src/hq/studio/avatarCastingModel.ts';
import { HQ_CREW_CHARACTER_IDS } from '../../src/shared/hqCrewCharacters.ts';

describe('AvatarCastingStudio — 3-slot lineup model & persistence rules', () => {
  it('exposes all 13 crew characters matching the server catalog without executives', () => {
    assert.deepEqual(
      CREW_CATALOG_ITEMS.map((c) => c.id),
      [...HQ_CREW_CHARACTER_IDS]
    );
    assert.ok(CREW_CATALOG_ITEMS.every((c) => c.name && c.outfitKo && c.outfitEn && c.descKo && c.descEn));
  });

  it('pre-selects all 3 existing executives in /dev executive suite mode and applies chosen avatars cleanly to pack', () => {
    const basePack = createDefaultInvtryOfficePack();
    const slots = buildInitialExecutiveSlots(basePack);
    assert.equal(slots.length, MAX_OFFICE_DESK_SLOTS);
    assert.deepEqual(
      slots.map((s) => s.agentId),
      ['exec-ceo', 'exec-aro', 'exec-cto']
    );
    assert.deepEqual(
      slots.map((s) => s.character),
      ['anchor', 'mirror', 'forge']
    );

    const updated = updateCastingSlot(
      updateCastingSlot(slots, 0, { character: 'pulse' }),
      2,
      { character: 'voxel' }
    );
    const nextPack = applyExecutiveCastingToPack(basePack, updated);
    assert.equal(validateOfficePackManifest(nextPack).valid, true);
    assert.equal(nextPack.agents[0].spriteKey, 'pulse');
    assert.equal(nextPack.agents[0].spriteBasePath, '/assets/dev-hq/sprites/clay');
    assert.match(nextPack.agents[0].portraitSrc, /clay\/pulse\.webp/);
    assert.equal(nextPack.agents[1].spriteKey, 'mirror');
    assert.equal(nextPack.agents[2].spriteKey, 'voxel');
    // Immutability check
    assert.equal(basePack.agents[0].spriteKey, 'anchor');
  });

  it('pre-selects all 3 existing Mooncrew agents when workspace already has 3, and allows up to 3 when fewer exist', () => {
    const existing3 = [
      { id: 'a1', displayName: 'Claude', toolKind: 'claude', character: 'pulse' },
      { id: 'a2', displayName: 'Cursor', toolKind: 'cursor', character: 'prism' },
      { id: 'a3', displayName: 'Scout', toolKind: 'antigravity', character: null },
    ];
    const slots3 = buildInitialMooncrewSlots(existing3);
    assert.equal(slots3.length, 3);
    assert.deepEqual(slots3.map((s) => s.agentId), ['a1', 'a2', 'a3']);
    assert.deepEqual(slots3.map((s) => s.character), ['pulse', 'prism', null]);
    // Cannot add a 4th desk slot
    assert.equal(addNextCastingSlot(slots3).length, 3);

    // Fresh workspace (0 agents) starts with 1 ready slot and can add up to 3
    const fresh1 = buildInitialMooncrewSlots([]);
    assert.equal(fresh1.length, 1);
    assert.equal(fresh1[0].agentId, null);
    const fresh2 = addNextCastingSlot(fresh1);
    const fresh3 = addNextCastingSlot(fresh2);
    const capped = addNextCastingSlot(fresh3);
    assert.equal(fresh3.length, 3);
    assert.equal(capped.length, 3);
    // Avoid duplicate default crew picks across newly added slots
    assert.equal(new Set(fresh3.map((s) => s.character)).size, 3);

    // Removing a draft slot works, but persisted slots and the last remaining slot stay protected
    assert.equal(removeDraftCastingSlot(fresh3, 2).length, 2);
    assert.equal(removeDraftCastingSlot(fresh1, 0).length, 1);
    assert.equal(removeDraftCastingSlot(slots3, 1).length, 3);
  });

  it('computes minimal API diff (new agents to create + existing agents whose character changed)', () => {
    const existing1 = [{ id: 'a1', displayName: 'Claude', toolKind: 'claude', character: 'pulse' }];
    let slots = buildInitialMooncrewSlots(existing1);
    slots = addNextCastingSlot(slots);
    slots = updateCastingSlot(slots, 0, { character: 'bridge' });
    slots = updateCastingSlot(slots, 1, { displayName: 'Cursor', toolKind: 'cursor', character: 'voxel' });

    const diff = computeCastingDiff(slots);
    assert.equal(diff.toCreate.length, 1);
    assert.equal(diff.toCreate[0].displayName, 'Cursor');
    assert.equal(diff.toCreate[0].character, 'voxel');
    assert.equal(diff.toUpdateCharacter.length, 1);
    assert.equal(diff.toUpdateCharacter[0].agentId, 'a1');
    assert.equal(diff.toUpdateCharacter[0].character, 'bridge');
  });

  it('resolves full-body pose sprite URLs cleanly for both crew clay figures and executives', () => {
    assert.match(resolveCastingSpriteUrl('pulse', 'stand'), /\/sprites\/clay\/pulse\.webp/);
    assert.match(resolveCastingSpriteUrl('pulse', 'walk'), /\/sprites\/clay\/pulse-walk\.webp/);
    assert.match(resolveCastingSpriteUrl('pulse', 'seated'), /\/sprites\/clay\/pulse-seated\.webp/);
    assert.match(resolveCastingSpriteUrl('anchor', 'stand'), /\/sprites-v2\/anchor-walk-0\.webp/);
    assert.match(resolveCastingSpriteUrl('anchor', 'seated'), /\/sprites-v2\/anchor-type-0\.webp/);
  });

  it('tracks uncommitted draft changes and stamps created agent IDs immutably to prevent duplicate creation', () => {
    const fresh = buildInitialMooncrewSlots([]);
    assert.equal(hasUncommittedCastingChanges(fresh), true);

    const committed = mergeCommittedCastingSlots(fresh, [
      { id: 'agt_1', displayName: 'Claude', toolKind: 'claude', character: 'pulse' },
    ]);
    assert.equal(fresh[0].agentId, null);
    assert.equal(committed[0].agentId, 'agt_1');
    assert.equal(committed[0].initialCharacter, 'pulse');
    assert.equal(hasUncommittedCastingChanges(committed), false);

    // Adding a 2nd desk after committing only marks the new desk for creation
    const withSecond = addNextCastingSlot(committed);
    assert.equal(hasUncommittedCastingChanges(withSecond), true);
    const diff = computeCastingDiff(withSecond);
    assert.equal(diff.toCreate.length, 1);
    assert.equal(diff.toCreate[0].slotIndex, 1);
    assert.equal(diff.toUpdateCharacter.length, 0);
  });

  it('maps HTTP commit errors to clear user-facing Korean and English messages', () => {
    assert.match(describeCastingCommitError(new Error('HQ_AGENT_CREATE_401'), 'ko'), /로그인/);
    assert.match(describeCastingCommitError(new Error('HQ_AGENT_CREATE_403'), 'ko'), /권한|6명/);
    assert.match(describeCastingCommitError(new Error('HQ_CHARACTER_429'), 'ko'), /잠시|다시/);
    assert.match(describeCastingCommitError(new Error('HQ_AGENT_CREATE_401'), 'en'), /session|sign in/i);
    assert.match(describeCastingCommitError(new Error('NETWORK'), 'en'), /try again/i);
  });
});

// [UPM-HQ-06][UPM-OPS-06] Phase 0 Avatar Casting Studio (up to 3 desk slots + existing 3 pre-selected)
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createDefaultInvtryOfficePack } from '../../src/office-platform/defaultInvtryPack.ts';
import { validateOfficePackManifest } from '../../src/office-platform/officePackSchema.ts';
import { CastingCommitError, commitMooncrewLineup } from '../../src/hq/studio/avatarCastingApi.ts';
import {
  CREW_CATALOG_ITEMS,
  MAX_OFFICE_DESK_SLOTS,
  addNextCastingSlot,
  applyExecutiveCastingToPack,
  buildInitialExecutiveSlots,
  buildInitialMooncrewSlots,
  canAddCastingSlot,
  computeCastingDiff,
  describeCastingCommitError,
  hasUncommittedCastingChanges,
  mergeCommittedCastingSlots,
  mergePartialCastingSlots,
  nextTrappedFocusIndex,
  removeDraftCastingSlot,
  resolveCastingSpriteUrl,
  updateCastingSlot,
} from '../../src/hq/studio/avatarCastingModel.ts';
import { HQ_CREW_CHARACTER_IDS } from '../../src/shared/hqCrewCharacters.js';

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

  it('preserves created agent IDs after a partial save failure so retry does not create duplicates', async () => {
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

    const calls: string[] = [];
    let failCharacterPut = true;
    const fetchCreateThenFailChar: typeof fetch = async (input, init) => {
      const method = init?.method ?? 'GET';
      const url = String(input);
      calls.push(`${method} ${url}`);
      if (method === 'POST' && url.endsWith('/agents')) {
        return json({ ok: true, agent: { id: 'agt_created_1', displayName: 'Claude', toolKind: 'claude' } }, 201);
      }
      if (method === 'PUT' && url.endsWith('/agents/agt_created_1/character')) {
        if (failCharacterPut) {
          failCharacterPut = false;
          return json({ ok: false, error: 'boom' }, 500);
        }
        return json({ ok: true, agentId: 'agt_created_1', character: 'pulse' });
      }
      return json({}, 404);
    };

    const slots = addNextCastingSlot(buildInitialMooncrewSlots([]));
    let partialErr: unknown = null;
    try {
      await commitMooncrewLineup('ws1', slots.slice(0, 1), fetchCreateThenFailChar);
    } catch (err) {
      partialErr = err;
    }
    assert.ok(partialErr instanceof CastingCommitError);
    assert.equal(partialErr.message, 'HQ_CHARACTER_500');
    assert.equal(partialErr.created.length, 1);
    assert.equal(partialErr.created[0].id, 'agt_created_1');
    assert.equal(partialErr.created[0].characterSaved, false);

    const merged = mergePartialCastingSlots(slots, partialErr.created, partialErr.updatedCharacterAgentIds);
    assert.equal(merged[0].agentId, 'agt_created_1');
    assert.equal(merged[0].initialCharacter, null);
    assert.equal(merged[0].character, 'pulse');
    assert.equal(merged[1].agentId, null);

    const retryDiff = computeCastingDiff(merged);
    assert.deepEqual(retryDiff.toCreate.map((s) => s.slotIndex), [1]);
    assert.deepEqual(retryDiff.toUpdateCharacter, [{ agentId: 'agt_created_1', character: 'pulse' }]);

    calls.length = 0;
    const retryCreated = await commitMooncrewLineup('ws1', merged.slice(0, 1), fetchCreateThenFailChar);
    assert.equal(retryCreated.length, 0);
    assert.deepEqual(calls, ['PUT /api/hq/v1/workspaces/ws1/agents/agt_created_1/character']);

    // Existing slot update that succeeds before a second failure is recorded in updatedCharacterAgentIds.
    const existing = buildInitialMooncrewSlots([
      { id: 'a0', displayName: 'Claude', toolKind: 'claude', character: 'pulse' },
      { id: 'a1', displayName: 'Cursor', toolKind: 'cursor', character: 'prism' },
    ]);
    const edited = updateCastingSlot(updateCastingSlot(existing, 0, { character: 'bridge' }), 1, { character: 'voxel' });
    const fetchSecondPutFail: typeof fetch = async (input, init) => {
      const url = String(input);
      if (init?.method === 'PUT' && url.endsWith('/agents/a0/character')) return json({ ok: true });
      return json({ ok: false }, 500);
    };
    let existingErr: unknown = null;
    try {
      await commitMooncrewLineup('ws1', edited, fetchSecondPutFail);
    } catch (err) {
      existingErr = err;
    }
    assert.ok(existingErr instanceof CastingCommitError);
    assert.deepEqual(existingErr.updatedCharacterAgentIds, ['a0']);
    const afterExisting = mergePartialCastingSlots(edited, existingErr.created, existingErr.updatedCharacterAgentIds);
    assert.equal(afterExisting[0].initialCharacter, 'bridge');
    assert.equal(afterExisting[1].initialCharacter, 'prism');
  });

  it('disallows adding desks on step 3 and wraps trapped modal focus indices at both ends', () => {
    assert.equal(canAddCastingSlot('mooncrew', 1, 1), true);
    assert.equal(canAddCastingSlot('mooncrew', 2, 2), true);
    assert.equal(canAddCastingSlot('mooncrew', 3, 1), false);
    assert.equal(canAddCastingSlot('mooncrew', 1, 3), false);
    assert.equal(canAddCastingSlot('executive', 2, 1), false);

    assert.equal(nextTrappedFocusIndex(-1, 0, false), -1);
    assert.equal(nextTrappedFocusIndex(0, 4, true), 3);
    assert.equal(nextTrappedFocusIndex(-1, 4, true), 3);
    assert.equal(nextTrappedFocusIndex(3, 4, false), 0);
    assert.equal(nextTrappedFocusIndex(-1, 4, false), 0);
    assert.equal(nextTrappedFocusIndex(1, 4, false), 2);
    assert.equal(nextTrappedFocusIndex(2, 4, true), 1);
  });

  it('uses the committed snapshot so slots added or edited during save stay uncommitted', () => {
    const existing = buildInitialMooncrewSlots([
      { id: 'a1', displayName: 'Claude', toolKind: 'claude', character: 'pulse' },
    ]);
    const snapshot = addNextCastingSlot(updateCastingSlot(existing, 0, { character: 'bridge' }));
    const editedWhileSaving = addNextCastingSlot(
      updateCastingSlot(updateCastingSlot(snapshot, 0, { character: 'prism' }), 1, { character: 'canvas' })
    );
    const merged = mergeCommittedCastingSlots(
      editedWhileSaving,
      [{ id: 'agt_2', displayName: 'Cursor', toolKind: 'cursor', character: 'voxel', slotIndex: 1 }],
      snapshot
    );
    assert.equal(merged[0].initialCharacter, 'bridge');
    assert.equal(merged[0].character, 'prism');
    assert.equal(merged[1].agentId, 'agt_2');
    assert.equal(merged[1].initialCharacter, snapshot[1].character);
    assert.equal(merged[1].character, 'canvas');
    assert.equal(merged[2].agentId, null);
    assert.equal(hasUncommittedCastingChanges(merged), true);
  });

  it('guards studio controls while saving and reflows the mobile topbar onto two rows', () => {
    const studio = readFileSync('src/hq/studio/AvatarCastingStudio.tsx', 'utf8');
    const stage = readFileSync('src/hq/studio/AvatarCastingStage.tsx', 'utf8');
    const css = readFileSync('src/hq/studio/avatarCastingStudio.css', 'utf8');
    assert.match(studio, /if \(!savingRef\.current\) onCloseRef\.current\(\)/);
    assert.match(studio, /mergeCommittedCastingSlots\(prev, created, snapshot\)/);
    assert.match(studio, /if \(stillDirty\)/);
    assert.match(studio, /disabled=\{saving\}/);
    assert.match(stage, /disabled=\{disabled\}/);
    const mobile = css.slice(css.indexOf('@media (max-width: 900px)'));
    assert.match(mobile, /grid-template-rows:\s*auto auto/);
    assert.match(mobile, /min-height:\s*56px/);
    assert.match(mobile, /overflow-x:\s*auto/);
    assert.match(mobile, /white-space:\s*nowrap/);
  });
});

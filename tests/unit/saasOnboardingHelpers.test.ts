import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  WORKSPACE_PAIR_GRID_STYLE,
  WORKSPACE_PAIR_INPUT_STYLE,
  WORKSPACE_PAIR_LABEL_STYLE,
  applyQuickWorkspacePack,
  onboardingNoticeColor,
  shouldRefreshBadgeNonce,
} from '../../src/dev-hq/exec-slice/saasOnboardingHelpers.ts';

const basePack = {
  packId: 'invtry-pack-v1',
  tenant: {
    tenantId: 'invtry-hq',
    brandName: 'iNVTRY',
    githubRepo: 'RaymandooMoon/Ainventory',
  },
};

describe('applyQuickWorkspacePack', () => {
  it('does not switch pack and returns ok: false when publish fails or throws', async () => {
    const applied: unknown[] = [];
    for (const status of [401, 500]) {
      const res = await applyQuickWorkspacePack({
        pack: basePack,
        next: { tenantId: 'acme-hq', brandName: 'Acme', githubRepo: 'acme/app' },
        fetchImpl: async () => new Response(JSON.stringify({ ok: false }), { status }),
        onApplied: (p) => applied.push(p),
      });
      assert.equal(res.ok, false);
      assert.equal(applied.length, 0);
    }

    const rejectedBody = await applyQuickWorkspacePack({
      pack: basePack,
      next: { tenantId: 'acme-hq', brandName: 'Acme', githubRepo: 'acme/app' },
      fetchImpl: async () => new Response(JSON.stringify({ ok: false }), { status: 200 }),
      onApplied: (p) => applied.push(p),
    });
    assert.equal(rejectedBody.ok, false);
    assert.equal(applied.length, 0);

    const offline = await applyQuickWorkspacePack({
      pack: basePack,
      next: { tenantId: 'acme-hq', brandName: 'Acme', githubRepo: 'acme/app' },
      fetchImpl: async () => {
        throw new Error('network down');
      },
      onApplied: (p) => applied.push(p),
    });
    assert.equal(offline.ok, false);
    assert.equal(applied.length, 0);
  });

  it('applies the pack only after a successful server publish response', async () => {
    const applied: Array<typeof basePack> = [];
    const res = await applyQuickWorkspacePack({
      pack: basePack,
      next: { tenantId: 'acme-hq', brandName: 'Acme', githubRepo: 'acme/app' },
      fetchImpl: async () => new Response(JSON.stringify({ ok: true }), { status: 201 }),
      onApplied: (p) => applied.push(p),
    });
    assert.equal(res.ok, true);
    assert.equal(applied.length, 1);
    assert.equal(applied[0].packId, 'acme-hq-pack-v1');
    assert.equal(applied[0].tenant.tenantId, 'acme-hq');
    assert.equal(applied[0].tenant.brandName, 'Acme');
    assert.equal(applied[0].tenant.githubRepo, 'acme/app');
  });
});

describe('onboarding notices and workspace input grid', () => {
  it('uses distinct colors for success and failure and refreshes badges only on ok', () => {
    assert.notEqual(onboardingNoticeColor(true, true), onboardingNoticeColor(false, true));
    assert.notEqual(onboardingNoticeColor(true, false), onboardingNoticeColor(false, false));
    assert.equal(shouldRefreshBadgeNonce(true), true);
    assert.equal(shouldRefreshBadgeNonce(false), false);
  });

  it('allows the brand and tenant inputs to shrink cleanly inside narrow viewports', () => {
    assert.equal(WORKSPACE_PAIR_GRID_STYLE.gridTemplateColumns, 'repeat(2, minmax(0, 1fr))');
    assert.equal(WORKSPACE_PAIR_LABEL_STYLE.minWidth, 0);
    assert.equal(WORKSPACE_PAIR_INPUT_STYLE.width, '100%');
    assert.equal(WORKSPACE_PAIR_INPUT_STYLE.minWidth, 0);
    assert.equal(WORKSPACE_PAIR_INPUT_STYLE.boxSizing, 'border-box');
  });
});

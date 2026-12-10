// [UPM-HQ-01] HQ beta entitlements: agent cap, one free appearance re-choice, plan defaults
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HQ_BETA_DEFAULTS,
  canAddAgent,
  consumeAppearanceRechoose,
  defaultEntitlementsForPlan,
  evaluateAppearanceChange,
} from '../../server/hq/hqEntitlements.js';
import { HQ_BRAND, isHqEnabled, isHqMockAuthAllowed } from '../../server/hq/hqConfig.js';

test('[UPM-HQ-01] beta defaults follow the masterplan (6 agents, 5 briefs, 7-day retention, 1 re-choice)', () => {
  assert.deepEqual(
    { ...HQ_BETA_DEFAULTS },
    {
      plan: 'beta_free',
      maxAgents: 6,
      appearanceChange: false,
      appearanceRechooseRemaining: 1,
      geminiBriefDaily: 5,
      retentionDays: 7,
    }
  );
  assert.ok(Object.isFrozen(HQ_BETA_DEFAULTS));
  const paid = defaultEntitlementsForPlan('paid');
  assert.equal(paid.appearanceChange, true);
  assert.equal(defaultEntitlementsForPlan('unknown-plan').plan, 'beta_free');
});

test('[UPM-HQ-01] canAddAgent blocks the 7th agent and rejects bad counts', () => {
  const ent = defaultEntitlementsForPlan('beta_free');
  assert.equal(canAddAgent(ent, 0), true);
  assert.equal(canAddAgent(ent, 5), true);
  assert.equal(canAddAgent(ent, 6), false);
  assert.equal(canAddAgent(ent, Number.NaN), false);
  assert.equal(canAddAgent(ent, -1), false);
});

test('[UPM-HQ-01] first appearance choice is free; a free user gets exactly one re-choice', () => {
  const ent = defaultEntitlementsForPlan('beta_free');
  const first = evaluateAppearanceChange(ent, { hasAppearance: false });
  assert.deepEqual(first, { allowed: true, consumesRechoose: false, reason: 'FIRST_CHOICE' });

  const second = evaluateAppearanceChange(ent, { hasAppearance: true });
  assert.deepEqual(second, { allowed: true, consumesRechoose: true, reason: 'BETA_RECHOOSE' });

  const after = consumeAppearanceRechoose(ent);
  assert.equal(after.appearanceRechooseRemaining, 0);
  assert.equal(ent.appearanceRechooseRemaining, 1, 'original entitlements must not mutate');

  const third = evaluateAppearanceChange(after, { hasAppearance: true });
  assert.deepEqual(third, { allowed: false, consumesRechoose: false, reason: 'APPEARANCE_LOCKED' });
  assert.equal(consumeAppearanceRechoose(after).appearanceRechooseRemaining, 0);
});

test('[UPM-HQ-01] paid plan changes appearance freely without consuming the re-choice', () => {
  const ent = defaultEntitlementsForPlan('paid');
  assert.deepEqual(evaluateAppearanceChange(ent, { hasAppearance: true }), {
    allowed: true,
    consumesRechoose: false,
    reason: 'PLAN_ALLOWS_CHANGE',
  });
});

test('[UPM-HQ-01] HQ is off by default and mock auth never runs in production', () => {
  assert.equal(isHqEnabled({}), false);
  assert.equal(isHqEnabled({ HQ_ENABLED: '1' }), true);
  assert.equal(isHqEnabled({ HQ_ENABLED: 'true' }), false);
  assert.equal(isHqMockAuthAllowed({ HQ_AUTH_MOCK: '1' }), true);
  assert.equal(isHqMockAuthAllowed({ HQ_AUTH_MOCK: '1', NODE_ENV: 'production' }), false);
  assert.equal(isHqMockAuthAllowed({ HQ_AUTH_MOCK: '1', K_SERVICE: 'ainventory' }), false);
  assert.equal(HQ_BRAND.apiBase, '/api/hq/v1');
  assert.equal(HQ_BRAND.appId, 'com.ainvtry.hq');
});

test('[UPM-HQ-01] PostgreSQL inserts into hq_* tables never append RETURNING id', async () => {
  const { appendReturningIdIfNeeded } = await import('../../server/dbAdapter.js');
  const { HQ_TABLES } = await import('../../server/hq/hqSchema.js');
  for (const table of HQ_TABLES) {
    const sql = `INSERT INTO ${table} (a) VALUES ($1)`;
    assert.equal(appendReturningIdIfNeeded(sql), sql, table);
  }
});

test('[UPM-HQ-01] only owners and admins may change a workspace', async () => {
  const { hasWorkspaceRole } = await import('../../server/hq/hqHttp.js');
  assert.equal(hasWorkspaceRole({ role: 'owner' }, ['owner', 'admin']), true);
  assert.equal(hasWorkspaceRole({ role: 'viewer' }, ['owner', 'admin']), false);
  assert.equal(hasWorkspaceRole(null, ['owner']), false);
});

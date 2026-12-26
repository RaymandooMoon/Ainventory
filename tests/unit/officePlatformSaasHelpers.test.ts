// [UPM-OPS-06] Public status payload falls back to timestampIso when createdAtIso is absent
import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPublicStatusPayload } from '../../server/officePlatformSaasHelpers.js';

test('[UPM-OPS-06] buildPublicStatusPayload counts timestampIso-only events for activeAgents and updatedAtIso', () => {
  const recentIso = new Date(Date.now() - 5 * 60_000).toISOString();
  const payload = buildPublicStatusPayload({
    tenantId: 'invtry-hq',
    brandName: 'iNVTRY',
    store: {
      events: [{ agentId: 'exec-cto', action: 'WORKING', sourceApp: 'oauth-worker', timestampIso: recentIso }],
      integrations: {},
      subscribers: new Set(),
    },
    pack: { agents: [{ id: 'exec-ceo' }, { id: 'exec-aro' }, { id: 'exec-cto' }] },
  });
  assert.equal(payload.status, 'live');
  assert.equal(payload.activeAgents, 1);
  assert.equal(payload.updatedAtIso, recentIso);

  const staleIso = new Date(Date.now() - 60 * 60_000).toISOString();
  const stale = buildPublicStatusPayload({
    tenantId: 'invtry-hq',
    brandName: 'iNVTRY',
    store: {
      events: [{ agentId: 'exec-cto', action: 'WORKING', sourceApp: 'oauth-worker', timestampIso: staleIso }],
      integrations: {},
      subscribers: new Set(),
    },
    pack: { agents: [{ id: 'exec-ceo' }, { id: 'exec-aro' }, { id: 'exec-cto' }] },
  });
  assert.equal(stale.status, 'standby');
  assert.equal(stale.activeAgents, 0);
  assert.equal(stale.updatedAtIso, staleIso);
});

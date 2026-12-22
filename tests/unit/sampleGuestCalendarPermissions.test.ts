// The signed-out sample guest may open the calendar's log and export buttons, and nothing more.
import test from 'node:test';
import assert from 'node:assert/strict';
import { getPermissionsForRole, SITE_DEMO_DEFAULT_PERMISSIONS } from '../../server/rbac.js';
import { hasUserPermission } from '../../src/utils/api.ts';

test('sample guest gets the calendar log and export buttons, never a server write or photo analysis', async () => {
  const perms = await getPermissionsForRole(null, 'guest');
  assert.ok(perms.includes('btn:calendar:log_wear'));
  assert.ok(perms.includes('btn:calendar:export_ics'));
  assert.ok(!perms.includes('calendar:write'), 'calendar writes stay in the visitor browser');
  assert.ok(!perms.includes('vision:analyze'), 'photo analysis stays closed');
  assert.ok(!SITE_DEMO_DEFAULT_PERMISSIONS.includes('btn:calendar:log_wear'), 'site demo set unchanged');
});

test('client check: sample guest yes, shared site demo no', () => {
  assert.equal(hasUserPermission({ role: 'guest' }, 'btn:calendar:log_wear'), true);
  assert.equal(hasUserPermission({ isSampleDemo: true }, 'btn:calendar:export_ics'), true);
  assert.equal(hasUserPermission({ role: 'site_demo' }, 'btn:calendar:log_wear'), false);
  assert.equal(hasUserPermission({ role: 'guest' }, 'calendar:write'), false);
});

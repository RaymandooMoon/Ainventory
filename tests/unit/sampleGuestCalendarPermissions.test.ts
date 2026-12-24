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

test('client check: sample guest and the shared site demo may log and export, never write on the server', () => {
  assert.equal(hasUserPermission({ role: 'guest' }, 'btn:calendar:log_wear'), true);
  assert.equal(hasUserPermission({ isSampleDemo: true }, 'btn:calendar:export_ics'), true);
  assert.equal(hasUserPermission({ role: 'site_demo', permissions: ['calendar:read'] }, 'btn:calendar:log_wear'), true);
  assert.equal(hasUserPermission({ role: 'site_demo', permissions: ['calendar:read'] }, 'calendar:write'), false);
  assert.equal(hasUserPermission({ role: 'member', permissions: [] }, 'btn:calendar:log_wear'), false);
  assert.equal(hasUserPermission({ role: 'guest' }, 'calendar:write'), false);
});

test('site demo calendar entries live in this browser: save, edit, list by closet, delete', async () => {
  const mem = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  };
  const store = await import('../../src/services/demoCalendarStore.ts');
  const a = store.saveDemoCalendarLog({
    closet_owner: 'sample', worn_date: '2026-12-22', outfit_id: null, status: 'worn',
    item_ids: [3, 4], weather_summary: '맑음', temp_c: 5, note: '',
  });
  assert.ok(a);
  assert.ok(a.id < 0, 'local ids never collide with server ids');
  store.saveDemoCalendarLog({ ...a, note: '출근룩' });
  store.saveDemoCalendarLog({
    closet_owner: 'other', worn_date: '2026-12-21', outfit_id: null, status: 'worn',
    item_ids: [1], weather_summary: '', temp_c: null, note: '',
  });
  const rows = store.listDemoCalendarLogs('sample');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].note, '출근룩');
  store.deleteDemoCalendarLog(a.id);
  assert.equal(store.listDemoCalendarLogs('sample').length, 0);
  delete (globalThis as { localStorage?: unknown }).localStorage;
});

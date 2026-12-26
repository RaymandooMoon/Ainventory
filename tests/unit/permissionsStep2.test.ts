import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  ACCESS_MENU_CATALOG,
  getPermissionDisplayMeta,
} from '../../src/utils/accessControl.ts';
import {
  DEFAULT_ROLE_PERMISSIONS,
  SAMPLE_GUEST_PERMISSIONS,
  SITE_DEMO_DEFAULT_PERMISSIONS,
  computeEffectivePermissions,
} from '../../server/rbac.js';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

describe('STEP 2 permissions: independent button switches and closet:read_own defaults', () => {
  it('does not attach shared closet:write to closet button items', () => {
    const closetMenu = ACCESS_MENU_CATALOG.find((m) => m.key === 'closet');
    assert.ok(closetMenu);
    for (const code of ['btn:closet:add', 'btn:closet:edit_delete', 'btn:closet:sample_import']) {
      const btn: { linkedApiPermissions?: unknown } | undefined = closetMenu.buttons.find((b) => b.code === code);
      assert.ok(btn, `Missing button ${code}`);
      assert.equal(btn.linkedApiPermissions, undefined, `${code} must not sync closet:write`);
    }
    assert.equal(getPermissionDisplayMeta('closet:write').labelEn, 'Closet · Modify Items');
  });

  it('toggles only btn.code from button switches in AdminManagementView', () => {
    const adminSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/AdminManagementView.jsx'),
      'utf8'
    );
    assert.doesNotMatch(adminSrc, /linkedApiPermissions/);
    assert.match(
      adminSrc,
      /handleToggleUserPermission\(\s*selectedUser,\s*btn\.code,\s*!btnAllowed\s*\)/
    );
  });

  it('grants closet:read_own by default only to admin and member and inherits missing user overrides', () => {
    assert.equal(DEFAULT_ROLE_PERMISSIONS.admin.includes('closet:read_own'), true);
    assert.equal(DEFAULT_ROLE_PERMISSIONS.member.includes('closet:read_own'), true);
    assert.equal(SITE_DEMO_DEFAULT_PERMISSIONS.includes('closet:read_own'), false);
    assert.equal(SITE_DEMO_DEFAULT_PERMISSIONS.includes('closet:read_sample'), true);
    assert.equal(SAMPLE_GUEST_PERMISSIONS.includes('closet:read_own'), false);
    assert.equal(SAMPLE_GUEST_PERMISSIONS.includes('closet:read_sample'), true);

    const withOtherOverride = computeEffectivePermissions(
      'member',
      DEFAULT_ROLE_PERMISSIONS.member,
      { 'btn:closet:add': 'deny' }
    );
    assert.equal(withOtherOverride.includes('closet:read_own'), true);
    assert.equal(withOtherOverride.includes('btn:closet:add'), false);

    const withExplicitDeny = computeEffectivePermissions(
      'member',
      DEFAULT_ROLE_PERMISSIONS.member,
      { 'closet:read_own': 'deny' }
    );
    assert.equal(withExplicitDeny.includes('closet:read_own'), false);
  });
});

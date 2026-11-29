import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  clearDeviceFaceNoticeDismissal,
  dismissDeviceFaceNotice,
  isDeviceFaceNoticeDismissed,
  isReturningAccountWithoutLocalFace,
  isReturningMemberAccount,
  shouldShowFloatingDeviceFaceNotice,
} from '../../src/utils/deviceFacePrivacyNotice.ts';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, val: string) => {
      map.set(key, val);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
}

describe('On-Device 0-Byte Face Privacy Reassurance Notice', () => {
  const returningUser = {
    id: 42,
    username: 'raymond',
    role: 'member',
    profileCompleted: true,
    personalColor: 'autumn_warm',
    skinToneHex: '#DFBA9B',
    heightCm: 176,
    garmentCount: 12,
    onboarding: { status: 'completed', completedCount: 4 },
  };

  it('identifies returning member accounts while excluding demos and brand-new accounts', () => {
    assert.equal(isReturningMemberAccount(returningUser), true);
    assert.equal(isReturningMemberAccount(null), false);
    assert.equal(isReturningMemberAccount({ ...returningUser, isSampleDemo: true }), false);
    assert.equal(isReturningMemberAccount({ ...returningUser, isSiteDemo: true }), false);
    assert.equal(isReturningMemberAccount({ ...returningUser, role: 'site_demo' }), false);
    assert.equal(
      isReturningMemberAccount({
        id: 99,
        username: 'brand_new_user',
        role: 'member',
        profileCompleted: false,
        garmentCount: 0,
        onboarding: { status: 'not_started', completedCount: 0 },
      }),
      false
    );
  });

  it('shows notice only when returning member has no local face on this device and IndexedDB check finished', () => {
    const storage = createMemoryStorage();

    // Still checking IndexedDB -> false (prevents flicker on original device)
    assert.equal(
      shouldShowFloatingDeviceFaceNotice({
        user: returningUser,
        hasLocalFacePhoto: false,
        hasMemorizedFaceMeta: false,
        faceMemoryChecked: false,
        storage,
      }),
      false
    );

    // Checked & no local face photo -> true
    assert.equal(
      shouldShowFloatingDeviceFaceNotice({
        user: returningUser,
        hasLocalFacePhoto: false,
        hasMemorizedFaceMeta: false,
        faceMemoryChecked: true,
        storage,
      }),
      true
    );

    // Local face photo present -> false
    assert.equal(
      shouldShowFloatingDeviceFaceNotice({
        user: returningUser,
        hasLocalFacePhoto: true,
        hasMemorizedFaceMeta: false,
        faceMemoryChecked: true,
        storage,
      }),
      false
    );

    // Local face memory metadata present -> false
    assert.equal(
      shouldShowFloatingDeviceFaceNotice({
        user: returningUser,
        hasLocalFacePhoto: false,
        hasMemorizedFaceMeta: true,
        faceMemoryChecked: true,
        storage,
      }),
      false
    );

    // Onboarding modal or onboarding resume banner or embed mode -> false
    assert.equal(
      shouldShowFloatingDeviceFaceNotice({
        user: returningUser,
        hasLocalFacePhoto: false,
        faceMemoryChecked: true,
        onboardingBannerVisible: true,
        storage,
      }),
      false
    );
    assert.equal(
      isReturningAccountWithoutLocalFace({
        user: returningUser,
        hasLocalFacePhoto: false,
        isEmbedMode: true,
      }),
      false
    );
  });

  it('scopes notice dismissal cleanly per user ID on the current device', () => {
    const storage = createMemoryStorage();
    assert.equal(isDeviceFaceNoticeDismissed(42, storage), false);

    dismissDeviceFaceNotice(42, storage);
    assert.equal(isDeviceFaceNoticeDismissed(42, storage), true);
    assert.equal(isDeviceFaceNoticeDismissed(77, storage), false);

    assert.equal(
      shouldShowFloatingDeviceFaceNotice({
        user: returningUser,
        hasLocalFacePhoto: false,
        faceMemoryChecked: true,
        storage,
      }),
      false
    );

    clearDeviceFaceNoticeDismissal(42, storage);
    assert.equal(isDeviceFaceNoticeDismissed(42, storage), false);
  });

  it('keeps privacy notice copy natural and free of disallowed jargon or punctuation spam', () => {
    const bannerSrc = fs.readFileSync(
      path.resolve(import.meta.dirname, '../../src/components/common/DeviceFacePrivacyBanner.tsx'),
      'utf8'
    );
    assert.equal(bannerSrc.includes('누끼'), false);
    assert.equal(bannerSrc.includes('—'), false);
    assert.equal(bannerSrc.includes('→'), false);
    assert.match(bannerSrc, /서버에 저장하지 않으니/);
    assert.match(bannerSrc, /never saved on our servers/);
  });
});

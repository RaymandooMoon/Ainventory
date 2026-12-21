import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

describe('Store readiness: iOS privacy manifest, entitlements, iNVTRY branding', () => {
  it('ships PrivacyInfo.xcprivacy with no tracking and the UserDefaults CA92.1 reason', () => {
    const manifest = read('ios/App/App/PrivacyInfo.xcprivacy');
    assert.match(manifest, /<key>NSPrivacyTracking<\/key>\s*<false\/>/);
    assert.match(manifest, /NSPrivacyAccessedAPICategoryUserDefaults/);
    assert.match(manifest, /<string>CA92\.1<\/string>/);
    assert.doesNotMatch(manifest, /<key>NSPrivacyCollectedDataTypeTracking<\/key>\s*<true\/>/);
  });

  it('ships App.entitlements with Associated Domains and push environment', () => {
    const entitlements = read('ios/App/App/App.entitlements');
    assert.match(entitlements, /<string>applinks:ainvtry\.com<\/string>/);
    assert.match(entitlements, /<key>aps-environment<\/key>/);
  });

  it('wires the privacy manifest and entitlements into the Xcode target', () => {
    const pbx = read('ios/App/App.xcodeproj/project.pbxproj');
    assert.match(pbx, /PrivacyInfo\.xcprivacy in Resources/);
    assert.equal((pbx.match(/CODE_SIGN_ENTITLEMENTS = App\/App\.entitlements;/g) ?? []).length, 2);
  });

  it('uses the iNVTRY display name on iOS and Android', () => {
    assert.match(read('ios/App/App/Info.plist'), /<key>CFBundleDisplayName<\/key>\s*<string>iNVTRY<\/string>/);
    const strings = read('android/app/src/main/res/values/strings.xml');
    assert.match(strings, /name="app_name">iNVTRY</);
    assert.doesNotMatch(strings, /A inventory/);
  });

  it('keeps READ_MEDIA_IMAGES out of the manifest and the review guide permission claims', () => {
    assert.doesNotMatch(read('android/app/src/main/AndroidManifest.xml'), /READ_MEDIA_IMAGES|READ_EXTERNAL_STORAGE/);
    const guide = read('docs/STORE_REVIEW_GUIDE.md');
    assert.doesNotMatch(guide, /`NSPhotoLibraryUsageDescription` \/ `READ_MEDIA_IMAGES`/);
    assert.match(guide, /system Photo Picker/);
  });
  it('maps every native permission to a used feature (W4 permissions audit)', () => {
    const manifest = read('android/app/src/main/AndroidManifest.xml');
    assert.match(manifest, /xmlns:tools="http:\/\/schemas\.android\.com\/tools"/);
    assert.match(manifest, /android\.permission\.SCHEDULE_EXACT_ALARM" tools:node="remove"/);
    assert.match(manifest, /android\.permission\.RECEIVE_BOOT_COMPLETED" tools:node="remove"/);
    assert.doesNotMatch(manifest, /<uses-permission android:name="android\.permission\.ACCESS_FINE_LOCATION"/);
    assert.doesNotMatch(manifest, /RECORD_AUDIO/);

    const plist = read('ios/App/App/Info.plist');
    assert.match(plist, /<key>NSPhotoLibraryAddUsageDescription<\/key>/);
    assert.doesNotMatch(plist, /NSMicrophoneUsageDescription|NSUserTrackingUsageDescription/);
    const location = plist.match(/<key>NSLocationWhenInUseUsageDescription<\/key>\s*<string>([^<]+)<\/string>/)?.[1] ?? '';
    assert.match(location, /세탁소/);
    assert.doesNotMatch(location, /날씨/, 'weather uses the picked city, not device location');
  });

  it('publishes a web account-deletion page that links into the in-app deletion card', () => {
    const page = read('site/public/account-deletion/index.html');
    assert.match(page, /href="\/app\/account\/delete"/);
    assert.match(page, /계정 및 개인 데이터 영구 삭제/);
    assert.doesNotMatch(page, /(password|비밀번호)\s*[:=]/i);
    assert.match(read('docs/STORE_SUBMISSION_CHECKLIST.md'), /대표님 결정 필요/);
  });
});

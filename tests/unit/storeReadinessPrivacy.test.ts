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

  it('ships iPhone only, declares exempt encryption and keeps no iPad-only plist keys (owner 12, 14)', () => {
    const pbx = read('ios/App/App.xcodeproj/project.pbxproj');
    assert.equal((pbx.match(/TARGETED_DEVICE_FAMILY = "?1"?;/g) ?? []).length, 2);
    assert.doesNotMatch(pbx, /TARGETED_DEVICE_FAMILY = "1,2"/);
    const plist = read('ios/App/App/Info.plist');
    assert.match(plist, /<key>ITSAppUsesNonExemptEncryption<\/key>\s*<false\/>/);
    assert.doesNotMatch(plist, /~ipad/);
  });

  it('localizes every iOS permission prompt in English and Korean (owner 13)', () => {
    const plist = read('ios/App/App/Info.plist');
    const keys = [...plist.matchAll(/<key>(NS\w+UsageDescription)<\/key>/g)].map((m) => m[1]);
    assert.ok(keys.length >= 4);
    for (const lang of ['en', 'ko']) {
      const strings = read(`ios/App/App/${lang}.lproj/InfoPlist.strings`);
      for (const key of keys) {
        assert.match(strings, new RegExp(`^"${key}" = "[^"]+";$`, 'm'), `${lang} missing ${key}`);
      }
    }
    assert.doesNotMatch(read('ios/App/App/en.lproj/InfoPlist.strings'), /[가-힣]/);
    assert.match(read('ios/App/App/ko.lproj/InfoPlist.strings'), /세탁소/);

    const pbx = read('ios/App/App.xcodeproj/project.pbxproj');
    assert.match(pbx, /InfoPlist\.strings in Resources \*\/ = \{isa = PBXBuildFile/);
    assert.match(pbx, /path = en\.lproj\/InfoPlist\.strings;/);
    assert.match(pbx, /path = ko\.lproj\/InfoPlist\.strings;/);
    assert.match(pbx, /\/\* InfoPlist\.strings \*\/ = \{\s*isa = PBXVariantGroup;/);
    assert.match(pbx, /knownRegions = \(\s*en,\s*Base,\s*ko,\s*\);/);
    assert.equal((pbx.match(/\{/g) ?? []).length, (pbx.match(/\}/g) ?? []).length);
    const ids = [...pbx.matchAll(/^\t\t([0-9A-F]{24}) \/\*[^*]*\*\/ = \{/gm)].map((m) => m[1]);
    assert.equal(new Set(ids).size, ids.length, 'object IDs must be unique');
  });

  it('declares body measurements as Other User Content, not Health (owner 10)', () => {
    const manifest = read('ios/App/App/PrivacyInfo.xcprivacy');
    assert.match(
      manifest,
      /<string>NSPrivacyCollectedDataTypeOtherUserContent<\/string>\s*<key>NSPrivacyCollectedDataTypeLinked<\/key>\s*<true\/>\s*<key>NSPrivacyCollectedDataTypeTracking<\/key>\s*<false\/>\s*<key>NSPrivacyCollectedDataTypePurposes<\/key>\s*<array>\s*<string>NSPrivacyCollectedDataTypePurposeAppFunctionality<\/string>/
    );
    assert.match(manifest, /body measurements/);
    assert.doesNotMatch(manifest, /NSPrivacyCollectedDataTypeHealth|NSPrivacyCollectedDataTypeFitness/);
  });
});

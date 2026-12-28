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
    assert.equal(page.match(/class="cta" href="\/account\/delete"/g)?.length, 2);
    assert.doesNotMatch(page, /href="\/app/);
    const sheet = read('src/components/AccountSettingsSheet.jsx');
    for (const name of ['회원 탈퇴', '회원 탈퇴하고 내 정보 지우기', '탈퇴 확인', 'Delete account', 'Delete account and my data', 'Confirm deletion']) {
      assert.ok(sheet.includes(`'${name}'`), `the app shows "${name}"`);
      assert.ok(page.includes(`<strong>${name}</strong>`), `the page names "${name}" as the app does`);
    }
    for (const line of ['백업이 만료될 때까지 사본이 남을 수 있습니다', 'backups may hold a copy until they expire']) {
      assert.ok(sheet.includes(line) && page.includes(line) && read('site/public/privacy/index.html').includes(line));
    }
    assert.doesNotMatch(page, /(password|비밀번호)\s*[:=]/i);
    assert.match(read('docs/STORE_SUBMISSION_CHECKLIST.md'), /## 8\. 대표님 결정과 진행 상태/);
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

  it('publishes /privacy/ and /support/ with the single public contact (owner 7)', () => {
    const contactEmail = 'raymond@ainvtry.com';
    assert.match(read('src/data/content.ts'), /contactEmail: 'raymond@ainvtry\.com'/);

    const privacy = read('site/public/privacy/index.html');
    const support = read('site/public/support/index.html');
    const deletion = read('site/public/account-deletion/index.html');
    assert.match(privacy, /<link rel="canonical" href="https:\/\/ainvtry\.com\/privacy\/" \/>/);
    assert.match(support, /<link rel="canonical" href="https:\/\/ainvtry\.com\/support\/" \/>/);

    for (const page of [privacy, support, deletion]) {
      const emails = new Set(page.match(/[\w.+-]+@[\w-]+\.[\w.]+/g) ?? []);
      assert.deepEqual([...emails], [contactEmail], 'one public contact address only');
    }

    // Korean first, then English.
    assert.ok(privacy.indexOf('개인정보처리방침') < privacy.indexOf('Privacy Policy</h1>'));
    assert.match(privacy, /시행일 2027년 1월 25일 \(2026년 12월 26일 공고, 이전 시행일 2026년 12월 22일\)/);
    assert.match(privacy, /Effective January 25, 2027 \(posted December 26, 2026; previously effective December 22, 2026\)/);

    // AI processing, consent and overseas transfer items required by PIPA.
    assert.match(privacy, /Google LLC — Gemini API \(미국\)/);
    assert.match(privacy, /앱에서 동의한 경우에만/);
    assert.match(privacy, /only after you agree in the app/);
    for (const term of ['받는 자', '이전 항목', '목적', '보유 기간', '거부 방법', 'HTTPS']) {
      assert.ok(privacy.includes(term), `privacy policy must state ${term}`);
    }
    for (const processor of ['Resend, Inc.', 'Cloudflare, Inc.', 'Google Maps Platform', '서울 리전', '토스페이먼츠']) {
      assert.ok(privacy.includes(processor), `privacy policy must name ${processor}`);
    }

    // Retention, children, security.
    assert.match(privacy, /5년/);
    assert.match(privacy, /전자상거래 등에서의 소비자보호에 관한 법률/);
    assert.match(privacy, /만 18세 이상/);
    assert.match(privacy, /보호자가 따로 동의한 경우에만/);
    assert.match(privacy, /scrypt/);
    assert.match(privacy, /TLS/);

    // Claims we cannot verify in code stay out.
    assert.doesNotMatch(privacy, /학습에 (사용|쓰)지 않|not used (for|to) train|never used for (AI )?training/i);
    assert.doesNotMatch(privacy, /법률 검토 완료|legal(ly)? review(ed)?/i);
    assert.doesNotMatch(privacy, /LegitGrails|Render/);

    // Findings 1 & 2: signed view URLs, bug-report photo route, weather memory cache, and place photo browser cache.
    assert.match(privacy, /15분 동안 다시 확인하지 않고 열립니다/);
    assert.match(privacy, /for 15 minutes without another check/);
    assert.match(privacy, /7일 동안 쓸 수 있는 서명 링크/);
    assert.match(privacy, /signed link valid for 7 days/);
    assert.doesNotMatch(privacy, /요청마다 로그인 세션과 옷장 접근 권한을 확인해 내려줍니다/);
    assert.doesNotMatch(privacy, /served only after checking the sign-in session and access to the closet/);
    assert.match(privacy, /최대 60분/);
    assert.match(privacy, /up to 60 minutes/);
    assert.match(privacy, /브라우저가 최대 5분/);
    assert.match(privacy, /browser may cache them for up to 5 minutes/);
    assert.doesNotMatch(privacy, /iNVTRY는 서버에 저장하지 않으며/);
    assert.doesNotMatch(privacy, /Not stored on our servers \(places used for weather/);

    // Cross-links between the three public pages.
    assert.match(privacy, /href="\/support\/"/);
    assert.match(privacy, /href="\/account-deletion\/"/);
    assert.match(support, /href="\/privacy\/"/);
    assert.match(support, /href="\/account-deletion\/"/);
    assert.match(deletion, /href="\/privacy\/"/);
    assert.match(deletion, /href="\/support\/"/);
    assert.match(deletion, /href="mailto:raymond@ainvtry\.com"/);
  });

  it('serves the public legal pages as static assets, not through the Worker', () => {
    const wrangler = read('wrangler.jsonc');
    assert.match(wrangler, /"directory": "\.\/dist-site"/);
    for (const route of ['/privacy', '/support', '/account-deletion']) {
      assert.ok(!wrangler.includes(`"${route}`), `${route} must stay a plain static asset`);
    }
    assert.match(read('vite.site.config.ts'), /publicDir: path\.resolve\(rootDir, 'public'\)/);
  });

  it('records every owner store decision (7-19) and the store form values in the checklist', () => {
    const checklist = read('docs/STORE_SUBMISSION_CHECKLIST.md');
    const section8 = checklist.slice(checklist.indexOf('## 8. 대표님 결정과 진행 상태'));
    for (let n = 7; n <= 19; n += 1) {
      assert.match(section8, new RegExp(`^\\| ${n} \\(\\d+\\) \\|`, 'm'), `decision ${n} row`);
    }
    assert.match(checklist, /\| Privacy Policy URL \| `https:\/\/ainvtry\.com\/privacy\/` \|/);
    assert.match(checklist, /\| Support URL \| `https:\/\/ainvtry\.com\/support\/` \|/);
    assert.match(checklist, /TARGETED_DEVICE_FAMILY = 1` \(iPhone 전용/);
    assert.match(checklist, /ITSAppUsesNonExemptEncryption = false/);
    assert.match(checklist, /만 18세 이상/);
    assert.match(checklist, /onboarding_demo/);
    // Body measurements are Other User Content, never Health.
    assert.match(checklist, /\| Other User Content \|[^\n]*신체 치수/);
    assert.match(checklist, /\| Other user-generated content \|[^\n]*신체 치수/);
    assert.doesNotMatch(checklist, /\| 신체 치수·체지방률 등 \| \*\*결정 필요\*\*/);
    // English App Review notes explain the demo sign-in and shared-demo deletion.
    const notes = checklist.slice(checklist.indexOf('### 3-5.'), checklist.indexOf('### 3-6.'));
    assert.match(notes, /Try onboarding from the start/);
    assert.match(notes, /removes that temporary account and all its data and signs you out/);
    assert.match(notes, /https:\/\/ainvtry\.com\/privacy\//);
  });
});

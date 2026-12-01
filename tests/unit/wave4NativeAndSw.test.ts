import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

describe('Wave 4 Native iOS/Android Packaging, Service Worker Push & Humanized Notification UI', () => {
  it('registers Web Push and notificationclick handlers in both public and site service workers', () => {
    for (const swPath of ['public/sw.js', 'site/public/sw.js']) {
      const src = readRepoFile(swPath);
      assert.match(src, /addEventListener\('push'/);
      assert.match(src, /addEventListener\('notificationclick'/);
      assert.match(src, /showNotification/);
      // Preserve strict API / IR / uploads bypass
      assert.match(src, /\/api/);
    }
  });

  it('configures AndroidManifest with POST_NOTIFICATIONS, App Links, and OAuth custom URI schemes', () => {
    const manifest = readRepoFile('android/app/src/main/AndroidManifest.xml');
    assert.match(manifest, /android\.permission\.POST_NOTIFICATIONS/);
    assert.match(manifest, /android:host="ainvtry\.com"/);
    assert.match(manifest, /android:pathPrefix="\/app"/);
    assert.match(manifest, /android:scheme="ainventory"/);
    assert.match(manifest, /android:scheme="com\.ainventory\.app"/);
  });

  it('configures iOS Capacitor project Info.plist permissions, URL schemes, and SwiftPM manifest', () => {
    const plist = readRepoFile('ios/App/App/Info.plist');
    assert.match(plist, /NSCameraUsageDescription/);
    assert.match(plist, /NSPhotoLibraryUsageDescription/);
    assert.match(plist, /NSLocationWhenInUseUsageDescription/);
    assert.match(plist, /CFBundleURLTypes/);
    assert.match(plist, /<string>ainventory<\/string>/);
    assert.match(plist, /<string>com\.ainventory\.app<\/string>/);

    const spmPath = path.join(REPO_ROOT, 'ios/App/CapApp-SPM/Package.swift');
    assert.equal(fs.existsSync(spmPath), true, 'Expected Capacitor 8 SwiftPM Package.swift in ios/');
  });

  it('wires nativeBridge @capacitor/browser OAuth helper and Apple Sign-In JS SDK cleanly', () => {
    const bridgeSrc = readRepoFile('src/utils/nativeBridge.ts');
    assert.match(bridgeSrc, /export async function isNativeCapacitorApp/);
    assert.match(bridgeSrc, /export async function openExternalOAuthUrl/);
    assert.match(bridgeSrc, /export async function initNativeDeepLinkListener/);
    assert.match(bridgeSrc, /@capacitor\/browser/);

    const loginSrc = readRepoFile('src/components/LoginView.jsx');
    assert.match(loginSrc, /openExternalOAuthUrl\(startUrl\)/);
    assert.match(
      loginSrc,
      /https:\/\/appleid\.cdn-apple\.com\/appleauth\/static\/jsapi\/appleid\/1\/en_US\/appleid\.auth\.js/
    );
    assert.match(loginSrc, /appleAuth\.signIn\(\)/);

    const appSrc = readRepoFile('src/App.jsx');
    assert.match(appSrc, /initNativeDeepLinkListener\(\)/);
  });

  it('renders AccountSettingsSheet notifications card with Humanized monochrome copy', () => {
    const src = readRepoFile('src/components/AccountSettingsSheet.jsx');
    assert.match(src, /data-account-notifications-card="true"/);
    assert.match(src, /data-notif-toggle=\{item\.field\}/);
    assert.match(src, /매일 아침 날씨 코디 알림 \(07:30\)/);
    assert.match(src, /잠자는 옷 주간 알림/);

    // Humanizer UI gate: ensure newly added notification section contains zero forbidden copy
    const startIdx = src.indexOf('data-account-notifications-card="true"');
    const endIdx = src.indexOf('Light / Dark / System Appearance');
    assert.ok(startIdx > 0 && endIdx > startIdx);
    const notifSection = src.slice(startIdx, endIdx);
    for (const forbidden of ['누끼', '모달', '원천 차단', '파편화된', '혁신적', 'effortlessly', 'seamless', 'leverage']) {
      assert.equal(notifSection.includes(forbidden), false, `Forbidden copy found: ${forbidden}`);
    }
  });

  it('ships GitHub Actions workflows for iOS TestFlight and daily weather push reminders', () => {
    const iosWf = readRepoFile('.github/workflows/ios-testflight.yml');
    assert.match(iosWf, /macos-/);
    assert.match(iosWf, /cap sync ios/);

    const pushWf = readRepoFile('.github/workflows/daily-weather-push.yml');
    assert.match(pushWf, /30 22 \* \* \*/);
    assert.match(pushWf, /scripts\/send-daily-reminders\.mjs/);
  });
});

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

function readPngHeader(filePath: string) {
  const buf = fs.readFileSync(filePath);
  assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${filePath} must be valid PNG`);
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const colorType = buf[25]; // 2 = RGB (no alpha), 6 = RGBA
  return { width, height, colorType };
}

describe('Wave 7: Native Store Branding, IAP Guideline 3.1.1 Guard, Bundle Preload Hygiene & Router Modularization', () => {
  it('ships genuine monochrome iNVTRY native iOS AppIcon (1024x1024 opaque RGB) & Splash assets', () => {
    const iosIconPath = path.join(
      ROOT,
      'ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png'
    );
    const iosIcon = readPngHeader(iosIconPath);
    assert.equal(iosIcon.width, 1024);
    assert.equal(iosIcon.height, 1024);
    assert.equal(
      iosIcon.colorType,
      2,
      'App Store Connect requires opaque RGB (colorType=2, zero alpha) on AppIcon-512@2x.png'
    );

    const iosSplashPath = path.join(
      ROOT,
      'ios/App/App/Assets.xcassets/Splash.imageset/splash-2732x2732.png'
    );
    const iosSplash = readPngHeader(iosSplashPath);
    assert.equal(iosSplash.width, 2732);
    assert.equal(iosSplash.height, 2732);
    assert.equal(iosSplash.colorType, 2);

    const androidAdaptiveXml = fs.readFileSync(
      path.join(ROOT, 'android/app/src/main/res/drawable-v24/ic_launcher_foreground.xml'),
      'utf8'
    );
    assert.ok(
      androidAdaptiveXml.includes('iNVTRY Monochrome Adaptive Icon Foreground'),
      'Android adaptive vector icon must replace Capacitor default placeholder'
    );
    const androidXxxhdpi = readPngHeader(
      path.join(ROOT, 'android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png')
    );
    assert.equal(androidXxxhdpi.width, 192);
    assert.equal(androidXxxhdpi.height, 192);
  });

  it('enforces Apple Guideline 3.1.1 & Play Billing native IAP guard in ProSubscriptionModal.tsx', () => {
    const src = fs.readFileSync(
      path.join(ROOT, 'src/components/ProSubscriptionModal.tsx'),
      'utf8'
    );
    assert.ok(src.includes('isNativeCapacitorApp'), 'must check Capacitor native shell');
    assert.ok(src.includes('data-pro-native-iap-guard="true"'), 'must render native IAP guard notice');
    assert.ok(
      src.includes('isNativeShell ? (') && src.includes('!isNativeShell ? ('),
      'must hide external web checkout CTA and web payment footnote inside native iOS/Android shell'
    );
  });

  it('keeps @imgly / onnxruntime strictly lazy-loaded out of dist/index.html (863KB mobile boot savings)', () => {
    for (const config of ['vite.config.ts', 'vite.site.config.ts']) {
      const viteCfg = fs.readFileSync(path.join(ROOT, config), 'utf8');
      assert.equal(
        viteCfg.includes("return 'vendor-imgly'"),
        false,
        `${config} must not force @imgly/onnxruntime into a manualChunk that traps preload-helper`
      );
    }

    const distIndexPath = path.join(ROOT, 'dist', 'index.html');
    if (fs.existsSync(distIndexPath)) {
      const distHtml = fs.readFileSync(distIndexPath, 'utf8');
      assert.equal(
        distHtml.includes('vendor-imgly'),
        false,
        'dist/index.html must NOT modulepreload vendor-imgly on initial page boot'
      );
      assert.equal(
        distHtml.includes('ort.bundle') || distHtml.includes('ort.webgpu'),
        false,
        'dist/index.html must NOT modulepreload ONNX runtime on initial page boot'
      );
      assert.equal(
        distHtml.includes('vendor-three'),
        false,
        'dist/index.html must NOT modulepreload vendor-three on initial page boot'
      );
      assert.equal(
        distHtml.includes('vendor-mediapipe'),
        false,
        'dist/index.html must NOT modulepreload vendor-mediapipe on initial page boot'
      );
    }
  });

  it('modularizes billing, push notification prefs, and account export into server/billingAndAccountRouter.js', () => {
    const routerPath = path.join(ROOT, 'server/billingAndAccountRouter.js');
    assert.ok(fs.existsSync(routerPath), 'server/billingAndAccountRouter.js must exist');
    const routerSrc = fs.readFileSync(routerPath, 'utf8');
    assert.ok(routerSrc.includes('export function registerBillingAndAccountRoutes'));
    assert.ok(routerSrc.includes("router.get('/billing/status'"));
    assert.ok(routerSrc.includes("router.get('/notifications/prefs'"));
    assert.ok(routerSrc.includes("router.get('/account/export'"));

    const apiSrc = fs.readFileSync(path.join(ROOT, 'server/api.js'), 'utf8');
    assert.ok(
      apiSrc.includes("import { registerBillingAndAccountRoutes } from './billingAndAccountRouter.js'"),
      'server/api.js must mount registerBillingAndAccountRoutes'
    );
    assert.ok(
      apiSrc.includes('registerBillingAndAccountRoutes(router, {'),
      'server/api.js must invoke registerBillingAndAccountRoutes'
    );
  });

  it('ships complete STORE_REVIEW_GUIDE.md and official Wave 1-6 E2E spec', () => {
    const guide = fs.readFileSync(path.join(ROOT, 'docs/STORE_REVIEW_GUIDE.md'), 'utf8');
    assert.ok(guide.includes('3.1.1'));
    assert.ok(guide.includes('DELETE /api/auth/account'));
    assert.ok(guide.includes('GET /api/account/export'));
    assert.ok(guide.includes('apple-app-site-association'));
    assert.ok(guide.includes('assetlinks.json'));
    assert.equal(guide.includes('7-day withdrawal'), false);
    assert.ok(guide.includes('no automatic renewal'));
    assert.ok(guide.includes('raymond@ainvtry.com'));

    const upm = fs.readFileSync(path.join(ROOT, 'src/contracts/userProcessMap.ts'), 'utf8');
    assert.equal(upm.includes('7일 청약철회'), false);
    assert.ok(upm.includes('자동 갱신 없음'));
    assert.ok(upm.includes('raymond@ainvtry.com'));

    const e2eSpec = fs.readFileSync(
      path.join(ROOT, 'tests/e2e/wave-commercial-flows.spec.ts'),
      'utf8'
    );
    assert.ok(e2eSpec.includes('data-gap-affiliate-sheet'));
    assert.ok(e2eSpec.includes('data-pro-subscription-modal'));
    assert.ok(e2eSpec.includes('data-care-archive-sheet'));
  });
});

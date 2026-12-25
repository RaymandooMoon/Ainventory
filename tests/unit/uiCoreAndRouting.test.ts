import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { readRepo } from '../helpers/repo.ts';
import { createAfterStatusCapsule } from '../../src/utils/afterStatusCapsule.ts';
import * as bridge from '../../src/utils/nativeBridge.ts';
import * as router from '../../src/utils/appRouter.ts';
import * as logo from '../../src/utils/logoTransition.ts';
import * as color from '../../src/shared/colorMath.js';
import * as ios from '../../src/utils/iosSafariCompat.ts';
import * as env3d from '../../src/three/stages/stageMaterials.ts';
import * as modal from '../../src/utils/modalA11y.ts';
import { analyzeShoppingCandidate } from '../../server/engine.js';

test('afterStatusCapsule shows once after active message', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let shown = 0;
  const notice = createAfterStatusCapsule(() => { shown += 1; });
  notice.schedule();
  t.mock.timers.tick(1000);
  bridge.emitStatusCapsule('3벌을 세탁 완료 처리했습니다.');
  t.mock.timers.tick(2400);
  assert.equal(shown, 0);
  t.mock.timers.tick(200);
  assert.equal(shown, 1);
  bridge.emitStatusCapsule('다른 알림');
  t.mock.timers.tick(10000);
  assert.equal(shown, 1);
});
test('afterStatusCapsule never shows a notice that was scheduled and then cancelled', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  try {
    let shown = 0;
    const notice = createAfterStatusCapsule(() => {
      shown += 1;
    });
    notice.schedule();
    notice.cancel();
    t.mock.timers.tick(10000);
    assert.equal(shown, 0);
  } finally {
    t.mock.timers.reset();
  }
});
test('appRouter OAuth, safe browser links, and one-shot logo flight TTL', () => {
  const chromeUa =
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 '
    + '(KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
  const safariUa =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 '
    + '(KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
  const kakaoIosUa = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 KAKAOTALK 11.2.0';
  const instaAndroidUa = 'Mozilla/5.0 (Linux; Android 14; SM-S928N) AppleWebKit/537.36 Instagram 345.0.0.34.96';
  const instaIosUa = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Instagram 345.0.0';
  assert.equal(router.detectAppBasePath('/app.html'), '');
  assert.equal(router.buildGoogleOAuthStartUrl({ returnTo: '/app/closet' }), '/api/auth/google/start?returnTo=%2Fapp%2Fcloset');
  assert.equal(router.buildGoogleOAuthStartUrl({ returnTo: '/app', mode: 'link' }), '/api/auth/google/start?returnTo=%2Fapp&mode=link');
  assert.deepEqual(router.parseOAuthCallbackParams('?auth_result=google_new'), { authResult: 'google_new', authError: null });
  assert.deepEqual(
    router.parseOAuthCallbackParams('?auth_error=account_email_conflict'),
    { authResult: null, authError: 'account_email_conflict' }
  );
  assert.match(router.formatOAuthErrorMessage('account_email_conflict', 'ko'), /이미 다른 방식으로/);
  assert.match(router.formatOAuthErrorMessage('access_denied', 'en'), /cancelled/i);
  const loginUrl = 'https://ainvtry.com/app/login';
  const encodedLoginUrl = encodeURIComponent(loginUrl);

  const chromeInApp = router.detectInAppBrowser(chromeUa);
  const chromeExternalUrl = router.buildExternalBrowserUrl(loginUrl, chromeUa);
  assert.equal(chromeInApp.isInApp, false);
  assert.equal(chromeExternalUrl, null);

  const safariInApp = router.detectInAppBrowser(safariUa);
  assert.equal(safariInApp.isInApp, false);

  const kakaoInApp = router.detectInAppBrowser(kakaoIosUa);
  const kakaoExternalUrl = router.buildExternalBrowserUrl(loginUrl, kakaoIosUa);
  const expectedKakaoUrl = `kakaotalk://web/openExternal?url=${encodedLoginUrl}`;
  assert.equal(kakaoInApp.isInApp, true);
  assert.equal(kakaoInApp.appName, 'KakaoTalk');
  assert.equal(kakaoExternalUrl, expectedKakaoUrl);

  const instaAndroidInApp = router.detectInAppBrowser(instaAndroidUa);
  const instaAndroidExternalUrl = router.buildExternalBrowserUrl(loginUrl, instaAndroidUa);
  const expectedInstaAndroidUrl = [
    'intent://ainvtry.com/app/login#Intent',
    'scheme=https',
    'package=com.android.chrome',
    `S.browser_fallback_url=${encodedLoginUrl}`,
    'end',
  ].join(';');
  assert.equal(instaAndroidInApp.isInApp, true);
  assert.equal(instaAndroidInApp.appName, 'Instagram');
  assert.equal(instaAndroidExternalUrl, expectedInstaAndroidUrl);

  const instaIosInApp = router.detectInAppBrowser(instaIosUa);
  const instaIosExternalUrl = router.buildExternalBrowserUrl(loginUrl, instaIosUa);
  assert.equal(instaIosInApp.isInApp, true);
  assert.equal(instaIosExternalUrl, null);
  assert.equal(router.buildExternalBrowserUrl('javascript:alert(1)', kakaoIosUa), null);
  const rect = { left: 80, top: 220, width: 240, height: 84 };
  logo.clearPendingLogoFlight();
  assert.equal(logo.capturePendingLogoFlight({ getBoundingClientRect: () => ({ left: 0, top: 0, width: 0, height: 0 }) }, 1000), null);
  logo.capturePendingLogoFlight({ getBoundingClientRect: () => rect }, 1000);
  assert.deepEqual(logo.consumePendingLogoFlight(1500), rect);
  assert.equal(logo.consumePendingLogoFlight(1600), null);
  logo.capturePendingLogoFlight({ getBoundingClientRect: () => rect }, 2000);
  assert.equal(logo.consumePendingLogoFlight(2000 + logo.MAX_LOGO_FLIGHT_AGE_MS + 1), null);
});
test('theme defaults to system and follows prefers-color-scheme', (t) => {
  const [origWin, origStore] = [globalThis.window, globalThis.localStorage];
  const set = (k: 'window' | 'localStorage', value: unknown) =>
    Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
  t.after(() => { set('window', origWin); set('localStorage', origStore); });
  const store = new Map<string, string>();
  set('localStorage', { getItem: (k: string) => store.get(k) ?? null });
  assert.equal(bridge.getThemePreference(), 'system');
  store.set('ainventory_theme_pref', 'invalid');
  assert.equal(bridge.getThemePreference(), 'system');
  store.set('ainventory_theme_pref', 'dark');
  assert.equal(bridge.getThemePreference(), 'dark');
  for (const [dark, exp] of [[true, 'dark'], [false, 'light']] as const) {
    set('window', { matchMedia: (q: string) => ({ matches: dark && q.includes('dark') }) });
    assert.equal(bridge.resolveEffectiveTheme('system'), exp);
  }
});
test('colorMath CIELAB invariants and unknown-color duplicate guard', () => {
  for (const bad of ['', null, undefined, 'invalid-hex', '#12345']) assert.equal(color.parseHexToRgb(bad), null);
  const [white, black] = [color.rgbToCieLab(255, 255, 255), color.rgbToCieLab(0, 0, 0)];
  assert.equal(white.L > 99.5 && white.L <= 100.1 && black.L >= -0.1 && black.L < 0.5, true);
  assert.equal(Math.abs(color.deltaE76(white, black) - color.deltaE76(black, white)) < 1e-9, true);
  assert.equal(color.colorSimilarityScore('#1D1D1F', '#1D1D1F'), 100);
  for (const [a, b] of [['', '#8E9299'], ['invalid-hex', '#8E9299'], ['#8E9299', ''], [null, '#8E9299']] as const) {
    assert.equal(color.colorSimilarityScore(a, b), null);
  }
  const closet = [
    {
      id: 1, name: '그레이 니트', category: 'top', subcategory: 'knit',
      color_name: '그레이', color_hex: '#8E9299', price: 120000, wear_count: 1, status: 'active',
    },
    {
      id: 2, name: '그레이 니트 2', category: 'top', subcategory: 'knit',
      color_name: '그레이', color_hex: '#8E9299', price: 110000, wear_count: 0, status: 'active',
    },
  ];
  const colorWords = /컬러|색감|톤|계열|그레이|차콜/;
  const unknown = analyzeShoppingCandidate(
    { name: '색상 미상 니트', category: 'top', subcategory: 'knit', color_name: '', color_hex: '', price: 90000 },
    closet,
    []
  );
  const unknownText = closet.reduce((t, item) => t.replaceAll(`'${item.name}'`, ''), `${unknown.headline} ${unknown.summary}`);
  assert.deepEqual([unknown.verdict, unknown.maxSimilarity, unknown.similarItems[0]?.colorCompared], ['consider', 80, false]);
  assert.doesNotMatch(unknownText, colorWords);
  const otherSub = analyzeShoppingCandidate(
    { name: '색상 미상 팬츠 후보', category: 'top', subcategory: 'coat', color_name: '', color_hex: 'invalid', price: 90000 },
    closet,
    []
  );
  assert.deepEqual([otherSub.verdict, otherSub.maxSimilarity], ['buy', 25]);
  assert.doesNotMatch(`${otherSub.headline} ${otherSub.summary}`, colorWords);
  const known = analyzeShoppingCandidate(
    { name: '그레이 니트 후보', category: 'top', subcategory: 'knit', color_name: '그레이', color_hex: '#8E9299', price: 90000 },
    closet,
    []
  );
  assert.deepEqual([known.verdict, known.maxSimilarity, known.similarItems[0]?.colorCompared], ['skip', 98, true]);
  const emptySubCloset = [{
    id: 10, name: '미분류 상의', category: 'top', subcategory: '',
    color_name: '', color_hex: '', price: 50000, wear_count: 0, status: 'active',
  }];
  const emptySub = analyzeShoppingCandidate(
    { name: '새 미분류 상의', category: 'top', subcategory: '', color_name: '', color_hex: '', price: 50000 },
    emptySubCloset,
    []
  );
  assert.deepEqual([emptySub.verdict, emptySub.maxSimilarity, emptySub.summary.includes('  ')], ['buy', 25, false]);
  assert.doesNotMatch(`${emptySub.headline} ${emptySub.summary}`, colorWords);
  const omittedSub = analyzeShoppingCandidate(
    { name: '종류 미상 상의', category: 'top', color_name: '', color_hex: '', price: 90000 },
    closet,
    []
  );
  assert.deepEqual([omittedSub.verdict, omittedSub.maxSimilarity], ['buy', 25]);
});
test('modal focus trap, Escape stack, and single-listener wiring', () => {
  const mk = (name: string) => ({ name, focus: () => undefined });
  const [first, mid, last, dlg] = [mk('first'), mk('mid'), mk('last'), mk('dlg')];
  const focusables = [first, mid, last];
  for (const [active, inside, shift, exp] of [
    [dlg, true, true, last], [dlg, true, false, first], [last, true, false, first],
    [first, true, true, last], [mid, true, false, null], [null, false, false, first],
    [null, false, true, last],
  ] as const) {
    assert.equal(
      modal.resolveTrapFocusTarget({ focusables, activeElement: active, activeInside: inside, shiftKey: shift, fallback: dlg }),
      exp
    );
  }
  assert.equal(
    modal.resolveTrapFocusTarget({ focusables: [], activeElement: null, activeInside: false, shiftKey: false, fallback: dlg }),
    dlg
  );
  const base = modal.getOpenModalCount();
  modal.pushOpenModal('sheet');
  modal.pushOpenModal('confirm');
  assert.deepEqual([modal.isTopOpenModal('confirm'), modal.isTopOpenModal('sheet')], [true, false]);
  modal.removeOpenModal('confirm');
  modal.pushOpenModal('sheet');
  assert.deepEqual([modal.isTopOpenModal('sheet'), modal.getOpenModalCount()], [true, base + 1]);
  modal.removeOpenModal('sheet');
  assert.equal(modal.getOpenModalCount(), base);
  for (const file of [
    'src/components/camera/LivePossessionCamera.tsx', 'src/components/BatchGarmentUploadSheet.tsx',
    'src/components/StoreQuickCheckModal.tsx', 'src/components/TravelPackingSheet.tsx',
    'src/components/WardrobeCareArchiveSheet.tsx', 'src/components/GapAffiliateSheet.tsx',
    'src/components/PermissionDeniedModal.jsx', 'src/components/common/PremiumCbtUpgradeModal.tsx',
    'src/components/ai/McpOAuthConsentModal.tsx', 'src/components/FittingStyleOptionsModal.jsx',
    'src/components/onboarding/StarterStylePickerModal.tsx', 'src/components/ProSubscriptionModal.tsx',
    'src/components/ResaleListingKitModal.tsx', 'src/components/authenticity/AuthenticityGuardModal.tsx',
    'src/components/progression/AtelierMasterySheet.tsx', 'src/components/InviteLandingOverlay.tsx',
  ]) {
    const src = readRepo(file);
    assert.match(src, /useModalA11y\(\{/, file);
    assert.match(src, /aria-modal="true"/, file);
    assert.match(src, /aria-label(ledby)?=/, file);
    assert.doesNotMatch(src, /addEventListener\('keydown'/, file);
  }
  const sheet = readRepo('src/components/common/AppUI.jsx');
  for (const re of [
    /isTopOpenModal\(modalStackId\)/,
    /resolveTrapFocusTarget\(/,
    /prevEl\.focus\(\)/,
    /const applyExpandedState = \(next\) =>/,
  ]) {
    assert.match(sheet, re);
  }
});
test('safely swallows InvalidStateError during pointer capture on iOS Safari touch cancel', () => {
  const el = {
    setPointerCapture() { throw new Error('InvalidStateError'); },
    hasPointerCapture: () => true,
    releasePointerCapture() { throw new Error('InvalidStateError'); },
  } as unknown as Element;
  assert.equal(ios.safeSetPointerCapture(el, 7), false);
  assert.doesNotThrow(() => ios.safeReleasePointerCapture(el, 7));
  assert.equal(ios.safeSetPointerCapture(null, 1), false);
});
test('never sets body { touch-action: none } and enables pan-y scrolling on HUD & modal scrollers', () => {
  const tokens = readRepo('src/site/styles/tokensAndShell.css');
  const modals = readRepo('src/site/styles/modalsAndAnalytics.css');
  const body = tokens.match(/body\s*\{[^}]*\}/)?.[0] ?? '';
  assert.deepEqual(
    [body.includes('touch-action: none'), body.includes('touch-action: manipulation'), tokens.includes("html[data-ios-safari='true']")],
    [false, true, true]
  );
  assert.match(readRepo('src/site/styles/stageHud.css'), /\.site-hud-scroll\s*\{[^}]*touch-action:\s*pan-y/);
  assert.match(modals, /\.site-modal-body\s*\{[^}]*touch-action:\s*pan-y/);
  assert.match(modals, /\.site-analytics-scroll\s*\{[^}]*touch-action:\s*pan-y/);
});
test('keeps mobile form inputs >= 16px to prevent iOS Safari focus auto-zoom lock', () => {
  assert.match(readRepo('src/site/styles/modalsAndAnalytics.css'), /\.site-newsletter-input\s*\{[^}]*font-size:\s*(?:1rem|16px)/);
  assert.match(readRepo('src/components/auth/loginAtelier.css'), /\.atelier-input\s*\{[^}]*font-size:\s*(?:16px|1rem)/);
});
test('prevents WebKit preserve-3d lazy-image blackouts, WebGL buffer wipe, and double-character relight ghosting', () => {
  const relight = readRepo('src/components/three/StudioCharacterRelightCanvas.tsx');
  const garment = readRepo('src/components/StudioGarmentImage.jsx');
  const renderIdx = relight.indexOf('renderer.render(scene, camera);');
  const readyTrueIdx = relight.indexOf('onReadyChangeRef.current?.(true);');
  assert.deepEqual(
    [
      garment.includes('loading="eager"'),
      garment.includes('[displaySrc, loadedSrc, isNearViewport]'),
      garment.includes('supportsCanvasWebpEncode'),
    ],
    [true, true, true]
  );
  assert.deepEqual(
    [
      relight.includes('preserveDrawingBuffer: true'),
      relight.includes('if (cssW === lastCssW && cssH === lastCssH) return;'),
      relight.includes('edgeBase > 0.0001 ? pow(edgeBase, 2.15) : 0.0'),
      renderIdx > 0 && readyTrueIdx > renderIdx,
      relight.indexOf('onReadyChangeRef.current?.(true);', readyTrueIdx + 1),
      relight.includes('rafFallbackId = window.setTimeout'),
      readRepo('src/utils/resourcePriority.ts').includes('fallbackTimer = window.setTimeout(runOnce, 120)'),
      readRepo('src/components/EditorialFlatLayBoard.jsx').includes("incomingEl.style.opacity = isRelightCanvasActive ? '0' : '1'"),
    ],
    [true, true, true, true, -1, true, true, true]
  );
});
test('hardens gyro permissions, GPU boot fallbacks, and iOS memory bounds', () => {
  const hook = readRepo('src/components/auth/useMarbleBackdropStage.ts');
  const scenes = readRepo('src/components/auth/loginThreeScenes.ts');
  const pacer = readRepo('src/utils/adaptiveFramePacer.ts');
  const hero = readRepo('src/site/SiteMarbleHero.tsx');
  const siteApp = readRepo('src/site/AinvtrySiteApp.tsx');
  const headers = readRepo('site/public/_headers');
  for (const banned of ["window.addEventListener('touchend', requestIosGyro", "addEventListener('click', requestIosGyro, true)"]) {
    assert.equal(hook.includes(banned), false, banned);
  }
  for (const req of [
    "stageEl.addEventListener('touchend', requestIosGyroOnStageTap", 'GYRO_IGNORE_SELECTOR',
    'gyroPermissionInFlight', 'gyroPermissionResolved', 'if (touchTotalMovedPx >= 14) return;',
    'devMotionCtor', "window.addEventListener('devicemotion', onDeviceMotionFallback",
    'reducedMotionOverride', 'systemReducedMotion && !reducedMotionOverrideRef.current',
    'hasTouchMotionHardware', 'const requiresIosPermission =\n      hasTouchMotionHardware &&',
    'onContextLostChange: (lost)', 'try {\n        controller = createControllerFn(',
  ]) assert.equal(hook.includes(req), true, req);
  assert.equal(/pow\(\s*\([^)]*-\s*[^)]*\)\s*\/[^,]+,\s*2\.0\s*\)/.test(scenes), false);
  assert.equal(scenes.includes('erfApprox('), false);
  for (const req of [
    'const safeRenderFrame = (dt: number) =>', 'allowHighRefresh: !isSoftwareGl && !isIosSafari',
    'antialias: false', "powerPreference: 'default'", 'initialGl.isContextLost()',
    'onContextLostChange?: (lost: boolean) => void', "canvas.style.opacity = '0'",
    'onContextLostChange?.(true)', 'onContextLostChange?.(false)',
  ]) assert.equal(scenes.includes(req), true, req);
  assert.equal(pacer.includes("if (tier === 'active60' && state.detectedRefreshHz <= 60)"), true);
  assert.equal(pacer.includes('if (!Number.isFinite(elapsed) || elapsed < 0)'), true);
  assert.deepEqual([hero.includes('rig.director.disposeInactiveStages('), hero.includes("preloadStageModule('studio')")], [true, false]);
  for (const req of [
    "(isIosWebKit ? activeStage === 'studio' : hasVisitedStudio)",
    'site-enable-3d-motion-btn',
    'site-enable-gyro-btn',
    'handleEnableSite3dMotion',
  ]) {
    assert.equal(siteApp.includes(req), true, req);
  }
  assert.equal(readRepo('src/three/stages/stageMaterials.ts').includes('softwareGlGlassFallback || isIosSafariRuntime()'), true);
  assert.equal(readRepo('src/components/three/threeRuntimeCapabilities.ts').includes('createLightweightStudioCubeEnvMap'), true);
  assert.deepEqual([headers.includes('accelerometer=(self)'), headers.includes('gyroscope=(self)')], [true, true]);
  assert.match(
    readRepo('src/site/styles/tokensAndShell.css'),
    /\.site-marble-stage\.is-webgl-fallback\s+\.site-marble-canvas\s*\{[^}]*opacity:\s*0/
  );
  assert.match(
    readRepo('src/components/auth/loginAtelier.css'),
    /\.atelier-backdrop-stage\.is-webgl-fallback\s+canvas\s*\{[^}]*opacity:\s*0/
  );
});
test(
  'builds a pre-filtered mipmap-complete 64x64 PMREM CubeTexture bypassing '
    + 'Three.js 0.187 256-sample GGX PMREMGenerator stalls on iOS Metal',
  () => {
    const env = env3d.createLightweightStudioCubeEnvMap() as THREE.CubeTexture & { isPMREMTexture?: boolean };
    const baseFaces = env.image as unknown as Array<{ image?: { width?: number } }>;
    assert.deepEqual(
      [
        env.isPMREMTexture,
        env.mapping,
        env.generateMipmaps,
        Array.isArray(env.image) && baseFaces.length,
        baseFaces[0]?.image?.width,
      ],
      [true, THREE.CubeReflectionMapping, false, 6, 64]
    );
    assert.deepEqual(
      env.mipmaps.map((m) => {
        const level = m as unknown as { width?: number; image?: unknown[] };
        return [level.width, Array.isArray(level.image) && level.image.length];
      }),
      [[32, 6], [16, 6], [8, 6], [4, 6], [2, 6], [1, 6]]
    );
    assert.doesNotThrow(() => env3d.disposeStudioEnvMap(env));
  }
);
test('Embedded studio auth-form and demo-logout guard', () => {
  const acct = readRepo('src/components/AccountSettingsSheet.jsx');
  assert.match(acct, /const isEmbedDemo\s*=\s*isLiveAppEmbedSession\(\)\s*&&\s*isSampleAccount;/);
  assert.match(acct, /\{!isEmbedDemo && \(\s*<button\s+id="account-logout-btn"/);
  assert.equal(acct.includes('const canDeleteAccount = !isSampleAccount && !isEmbedDemo;'), true);
  assert.equal(acct.includes('const canChangePassword = !isSampleAccount && !isEmbedDemo;'), true);
  const login = readRepo('src/components/LoginView.jsx');
  const embed = login.slice(login.indexOf('{isEmbedMode ? ('), login.indexOf(') : (', login.indexOf('{isEmbedMode ? (')));
  assert.equal(embed.includes('{sampleDemoRow}'), true);
  for (const s of ['<form', 'GoogleSignInButton', 'login-submit-btn']) assert.equal(embed.includes(s), false);
});
test('Embedded Live Studio screen sync (Calendar tab regression guard)', () => {
  const app = readRepo('src/App.jsx');
  const overlay = readRepo('src/site/LiveAppStageOverlay.tsx');
  assert.match(readRepo('src/site/liveAppEmbed.tsx'), /export type LiveAppScreenId =[^;]*'calendar'/);
  assert.match(readRepo('src/three/stageTypes.ts'), /studioPreviewScreen:[^;]*'calendar'/);
  assert.equal(app.includes("target.key === 'calendar' || target.key === 'admin' ? 'outfits'"), false);
  assert.deepEqual(
    [
      app.includes("type: 'ainvtry-live-app-screen'") && app.includes('screen: target.key'),
      app.includes("detail.screen === 'calendar'"),
    ],
    [true, true]
  );
  assert.deepEqual(
    [
      overlay.includes("screenVal === 'calendar'"),
      overlay.includes('lastSyncedScreenRef.current = screenVal'),
      overlay.includes('...(includeScreen ? { screen: nextScreen } : {})'),
    ],
    [true, true, true]
  );
});

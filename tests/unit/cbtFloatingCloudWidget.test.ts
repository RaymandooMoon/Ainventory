import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, it } from 'node:test';
import {
  BEFORE_SCREENSHOT_EVENT,
  CLOUD_POSITION_STORAGE_KEY,
  DEFAULT_CLOUD_MARGINS,
  DEFAULT_CLOUD_POS_RATIO,
  DOM_CAPTURE_TIMEOUT_MS,
  DRAG_THRESHOLD_PX,
  LEGACY_CLOUD_POSITION_STORAGE_KEY,
  MAX_DIAGNOSTICS_ENTRIES,
  MAX_EXTRA_FEEDBACK_ATTACHMENTS,
  OPEN_FEEDBACK_EVENT,
  TOUCH_HOLD_DELAY_MS,
  captureAppViewportScreenshot,
  captureInstantViewportSnapshot,
  clampCloudPosition,
  clearDiagnosticsForTests,
  compressImageFileToDataUrl,
  getRecentDiagnostics,
  installDiagnosticsCollector,
  isDragExceeded,
  isTouchHoldReady,
  isTouchTapRelease,
  migrateLegacyCloudPositionStorage,
  recordDiagnosticEntry,
  resolveCloudPositionFromRatio,
  scrubSecretText,
  setDiagnosticsAccountKey,
  shouldIncludeNodeInCapture,
  snapCloudPositionToNearestEdge,
  snapCloudRatioToEdge,
  toCloudPositionRatio,
} from '../../src/utils/screenCaptureService.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

function readText(relPath: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

describe('CBT Floating Cloud Feedback Widget & WebGL Capture', () => {
  beforeEach(() => {
    clearDiagnosticsForTests();
  });

  describe('clampCloudPosition & ratio projection', () => {
    const mobileBounds = {
      viewportWidth: 390,
      viewportHeight: 844,
      buttonWidth: 88,
      buttonHeight: 44,
    };

    it('clamps coordinates inside safe viewport margins (top>=56, bottom<=vh-86, left>=8, right<=vw-w-8)', () => {
      assert.deepEqual(clampCloudPosition(-120, -40, mobileBounds), {
        x: 8,
        y: 56,
      });

      assert.deepEqual(clampCloudPosition(999, 999, mobileBounds), {
        x: 390 - 88 - 8,
        y: 844 - 44 - 86,
      });

      assert.deepEqual(clampCloudPosition(180, 340, mobileBounds), {
        x: 180,
        y: 340,
      });
    });

    it('gracefully clamps non-finite values and tiny viewports without NaN', () => {
      const recovered = clampCloudPosition(Number.NaN, Number.POSITIVE_INFINITY, mobileBounds);
      assert.ok(Number.isFinite(recovered.x) && recovered.x >= 8);
      assert.ok(Number.isFinite(recovered.y) && recovered.y >= 56);

      const tiny = clampCloudPosition(200, 200, {
        viewportWidth: 80,
        viewportHeight: 120,
        buttonWidth: 88,
        buttonHeight: 44,
      });
      assert.deepEqual(tiny, { x: 8, y: 56 });
    });

    it('places default ratio (0, 1) in the bottom-left corner above the dock and round-trips across viewport resize', () => {
      assert.deepEqual(DEFAULT_CLOUD_POS_RATIO, { xRatio: 0, yRatio: 1 });
      const mobilePos = resolveCloudPositionFromRatio(DEFAULT_CLOUD_POS_RATIO, mobileBounds);
      assert.equal(mobilePos.x, 8);
      // Bottom edge sits on the dock margin (86px), clear of the dock itself.
      assert.equal(mobilePos.y + mobileBounds.buttonHeight, mobileBounds.viewportHeight - 86);

      // 1280px desktop: the studio card starts at x=104, so the default stays in the gutter.
      const gutterPos = resolveCloudPositionFromRatio(DEFAULT_CLOUD_POS_RATIO, {
        viewportWidth: 1280,
        viewportHeight: 800,
        buttonWidth: 86,
        buttonHeight: 44,
      });
      assert.ok(gutterPos.x + 86 <= 104);

      const savedRatio = toCloudPositionRatio(mobilePos, mobileBounds);
      const desktopBounds = {
        viewportWidth: 1440,
        viewportHeight: 900,
        buttonWidth: 88,
        buttonHeight: 44,
      };
      const desktopPos = resolveCloudPositionFromRatio(savedRatio, desktopBounds);
      assert.ok(desktopPos.x >= 8 && desktopPos.x <= 120);
      assert.equal(desktopPos.y, 900 - 44 - 86);
    });
  });

  describe('isDragExceeded', () => {
    it('suppresses click strictly when movement distance exceeds 8px', () => {
      assert.equal(DRAG_THRESHOLD_PX, 8);
      assert.equal(isDragExceeded(100, 100, 100, 100), false);
      assert.equal(isDragExceeded(100, 100, 105, 100), false);
      assert.equal(isDragExceeded(100, 100, 108, 100), false);
      // 4.8^2 + 6.4^2 = 64 => exact 8px boundary
      assert.equal(isDragExceeded(100, 100, 104.8, 106.4), false);

      assert.equal(isDragExceeded(100, 100, 108.1, 100), true);
      assert.equal(isDragExceeded(100, 100, 106, 106), true);
      assert.equal(isDragExceeded(Number.NaN, 100, 200, 200), false);
    });
  });

  describe('diagnostics ring buffer & secret scrubbing', () => {
    it('scrubs Bearer tokens, JWTs, passwords, token params, and api_key secrets', () => {
      const fakeGoogleKey = ['AIza', 'SyA1234567890abcdef'].join('');
      const fakeResendKey = ['re', 'live', '1234567890abcd'].join('_');
      const sample = [
        'recommendation renderTarget failed: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcDEF12345',
        `url=https://ainvtry.com/api?token=secret_tok_999&api_key=${fakeGoogleKey}`,
        `providerKey=${fakeResendKey}`,
        'payload={"password":"MySuperSecret123!","refresh_token":"rt_live_987654321"}',
      ].join(' | ');

      const scrubbed = scrubSecretText(sample, 1000);
      assert.ok(scrubbed.includes('recommendation renderTarget'), 'Normal English words must not be mangled');
      assert.ok(!scrubbed.includes('eyJhbGciOiJIUzI1Ni'), 'JWT must be redacted');
      assert.ok(!scrubbed.includes('secret_tok_999'), 'token query value must be redacted');
      assert.ok(!scrubbed.includes(fakeGoogleKey), 'API key must be redacted');
      assert.ok(!scrubbed.includes(fakeResendKey), 'Resend key must be redacted');
      assert.ok(!scrubbed.includes('MySuperSecret123!'), 'password must be redacted');
      assert.ok(!scrubbed.includes('rt_live_987654321'), 'refresh_token must be redacted');
      assert.match(scrubbed, /Bearer \[REDACTED\]/);
      assert.match(scrubbed, /\[REDACTED\]/);
    });

    it('keeps a bounded 20-entry scrubbed ring buffer for a known member and returns immutable copies', () => {
      setDiagnosticsAccountKey('id:1');
      for (let i = 1; i <= 25; i += 1) {
        recordDiagnosticEntry({
          kind: i % 2 === 0 ? 'unhandledrejection' : 'error',
          message: `Error #${i} Bearer tok_${i}_very_secret_value`,
          source: `https://ainvtry.com/app.js?token=leak_${i}`,
          line: i,
          accountKey: 'id:1',
        });
      }

      const entries = getRecentDiagnostics('id:1');
      assert.equal(entries.length, MAX_DIAGNOSTICS_ENTRIES);
      assert.match(entries[0].message, /^Error #6 Bearer \[REDACTED\]$/);
      assert.match(entries[19].message, /^Error #25 Bearer \[REDACTED\]$/);
      assert.equal(entries[19].source, 'https://ainvtry.com/app.js');
      assert.ok(!entries.some((e) => e.message.includes('very_secret_value')));

      // Verify immutability of returned snapshot
      entries.pop();
      assert.equal(getRecentDiagnostics().length, MAX_DIAGNOSTICS_ENTRIES);
    });

    it('attaches and cleans up listeners safely without filing unattributed global errors under the active member', () => {
      const listeners = new Map<string, Set<(ev: unknown) => void>>();
      const prevWindow = globalThis.window;

      const mockWindow = {
        addEventListener(type: string, fn: (ev: unknown) => void) {
          if (!listeners.has(type)) listeners.set(type, new Set());
          listeners.get(type)!.add(fn);
        },
        removeEventListener(type: string, fn: (ev: unknown) => void) {
          listeners.get(type)?.delete(fn);
        },
      };

      Object.defineProperty(globalThis, 'window', {
        value: mockWindow,
        configurable: true,
        writable: true,
      });

      try {
        setDiagnosticsAccountKey('id:2');
        const dispose = installDiagnosticsCollector();
        assert.equal(listeners.get('error')?.size, 1);
        assert.equal(listeners.get('unhandledrejection')?.size, 1);

        const fakeSkKey = ['sk', 'test', '123456789012345'].join('_');
        for (const fn of listeners.get('error') ?? []) {
          fn({
            message: `Boom api_key=${fakeSkKey}`,
            filename: 'https://ainvtry.com/bundle.js?token=abc',
            lineno: 42,
            colno: 7,
          });
        }
        for (const fn of listeners.get('unhandledrejection') ?? []) {
          fn({
            reason: new Error('Reject password=hunter2_secret'),
          });
        }

        assert.equal(getRecentDiagnostics('id:2').length, 0);
        assert.equal(getRecentDiagnostics().length, 0);

        dispose();
        assert.equal(listeners.get('error')?.size, 0);
        assert.equal(listeners.get('unhandledrejection')?.size, 0);
      } finally {
        Object.defineProperty(globalThis, 'window', {
          value: prevWindow,
          configurable: true,
          writable: true,
        });
      }
    });
  });

  describe('screen capture DOM node filtering', () => {
    function makeMockElement(opts: {
      tagName?: string;
      attrs?: Record<string, string>;
      classes?: string[];
    }): Node {
      const attrs = opts.attrs ?? {};
      const classSet = new Set(opts.classes ?? []);
      return {
        nodeType: 1,
        tagName: (opts.tagName ?? 'DIV').toUpperCase(),
        getAttribute(name: string) {
          return attrs[name] ?? null;
        },
        classList: {
          contains(cls: string) {
            return classSet.has(cls);
          },
        },
      } as unknown as Node;
    }

    it('filters feedback widgets, sheets, iframes, gm-style maps, and cross-origin map tile images', () => {
      assert.equal(
        shouldIncludeNodeInCapture(
          makeMockElement({ attrs: { 'data-feedback-capture-ignore': 'true' } })
        ),
        false
      );
      assert.equal(
        shouldIncludeNodeInCapture(
          makeMockElement({ attrs: { 'data-cbt-feedback-sheet': 'true' } })
        ),
        false
      );
      assert.equal(
        shouldIncludeNodeInCapture(makeMockElement({ classes: ['gm-style'] })),
        false
      );
      assert.equal(
        shouldIncludeNodeInCapture(makeMockElement({ tagName: 'IFRAME' })),
        false
      );
      assert.equal(
        shouldIncludeNodeInCapture(
          makeMockElement({
            tagName: 'IMG',
            attrs: { src: 'https://maps.googleapis.com/maps/vt?pb=123' },
          })
        ),
        false
      );
      assert.equal(
        shouldIncludeNodeInCapture(
          makeMockElement({
            tagName: 'IMG',
            attrs: { src: '/seed/cyber-black-moto-jacket.webp' },
          })
        ),
        true
      );
      assert.equal(shouldIncludeNodeInCapture({ nodeType: 3 } as unknown as Node), true);
    });
  });

  describe('CSS opacity synchronization, animations & accessibility contract', () => {
    it('binds --hig-nav-bg-opacity and --hig-overlay-blur on both .cbt-cloud-fab and .cbt-feedback-sheet in light & dark themes', () => {
      const css = readText('src/components/CbtFloatingCloudWidget.css');

      // Cloud FAB light + dark exact opacity sync
      assert.match(
        css,
        /\.cbt-cloud-fab\s*\{[\s\S]*?background:\s*rgba\(255,\s*255,\s*255,\s*clamp\(0\.15,\s*var\(--hig-nav-bg-opacity,\s*0\.72\),\s*0\.96\)\);/
      );
      assert.match(
        css,
        /\.cbt-cloud-fab\s*\{[\s\S]*?backdrop-filter:\s*blur\(var\(--hig-overlay-blur,\s*8px\)\);/
      );
      assert.match(
        css,
        /\[data-theme='dark'\]\s*\.cbt-cloud-fab[\s\S]*?background:\s*rgba\(28,\s*28,\s*30,\s*clamp\(0\.15,\s*var\(--hig-nav-bg-opacity,\s*0\.66\),\s*0\.96\)\);/
      );

      // Option A bottom sheet light + dark opacity sync with legibility floor
      assert.match(
        css,
        /\.cbt-feedback-sheet\s*\{[\s\S]*?clamp\(0\.96,\s*calc\(var\(--hig-nav-bg-opacity,\s*0\.72\)\s*\+\s*0\.18\),\s*0\.98\)/
      );
      assert.match(
        css,
        /\.cbt-feedback-sheet\s*\{[\s\S]*?backdrop-filter:\s*blur\(var\(--hig-overlay-blur,\s*8px\)\)/
      );
      assert.match(
        css,
        /\[data-theme='dark'\]\s*\.cbt-feedback-sheet[\s\S]*?clamp\(0\.96,\s*calc\(var\(--hig-nav-bg-opacity,\s*0\.66\)\s*\+\s*0\.22\),\s*0\.98\)/
      );

      // Layering, drag physics, cute cloud motion, and reduced-motion guard
      assert.match(css, /z-index:\s*10100;/);
      assert.match(css, /z-index:\s*12500;/);
      // Set before the gesture starts: a change during a touch would not stop the page from panning.
      assert.match(css, /\.cbt-cloud-fab\s*\{[^}]*touch-action:\s*none;/);
      assert.match(css, /@keyframes\s+cbtCloudFloat/);
      assert.match(css, /@keyframes\s+cbtCloudBlink/);
      assert.match(css, /transform:\s*scale\(1\.06,\s*0\.94\);/);
      assert.match(css, /cubic-bezier\(0\.34,\s*1\.56,\s*0\.64,\s*1\)/);
      assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
    });
  });

  describe('WebGL screenshot preservation & component contract', () => {
    it('enables preserveDrawingBuffer: true and synchronous ainvtry:before-screenshot hooks in Three.js stages', () => {
      const studioSrc = readText('src/components/three/StudioThreeStageLayer.tsx');
      const gachaSrc = readText('src/components/three/StoreThreeGachaStage.tsx');
      const portalSrc = readText('src/components/gacha/GachaFullScreenPortal.tsx');

      assert.equal(BEFORE_SCREENSHOT_EVENT, 'ainvtry:before-screenshot');
      assert.equal(OPEN_FEEDBACK_EVENT, 'ainvtry:open-feedback');
      assert.equal(CLOUD_POSITION_STORAGE_KEY, 'ainventory_cbt_cloud_pos_v2');
      assert.equal(LEGACY_CLOUD_POSITION_STORAGE_KEY, 'ainventory_cbt_cloud_pos_v1');
      assert.equal(TOUCH_HOLD_DELAY_MS, 350);

      for (const [label, src] of [
        ['StudioThreeStageLayer.tsx', studioSrc],
        ['StoreThreeGachaStage.tsx', gachaSrc],
        ['GachaFullScreenPortal.tsx', portalSrc],
      ] as const) {
        assert.match(
          src,
          /preserveDrawingBuffer:\s*true/,
          `${label} must enable preserveDrawingBuffer: true`
        );
        assert.match(
          src,
          /window\.addEventListener\('ainvtry:before-screenshot',\s*onBeforeScreenshot\)/,
          `${label} must listen for ainvtry:before-screenshot`
        );
        assert.match(
          src,
          /window\.removeEventListener\('ainvtry:before-screenshot',\s*onBeforeScreenshot\)/,
          `${label} must clean up ainvtry:before-screenshot on unmount`
        );
      }
    });

    it('implements exact widget contract, embed auto-hide, capture-ignore tags, and humanized KO/EN copy', () => {
      const widgetSrc = readText('src/components/CbtFloatingCloudWidget.tsx');

      // Contract & hooks
      assert.match(widgetSrc, /export interface CbtFloatingCloudWidgetProps/);
      assert.match(widgetSrc, /export default function CbtFloatingCloudWidget/);
      assert.match(widgetSrc, /isLiveAppEmbedSession\(\)/);
      assert.match(widgetSrc, /data-feedback-capture-ignore="true"/);
      assert.match(widgetSrc, /data-cbt-feedback-sheet="true"/);
      assert.match(widgetSrc, /resolveApiUrl\('\/cbt\/feedback'\)/);
      assert.match(widgetSrc, /OPEN_FEEDBACK_EVENT/);
      assert.match(widgetSrc, /CLOUD_POSITION_STORAGE_KEY/);
      assert.match(widgetSrc, /maxLength=\{MAX_MESSAGE_LENGTH\}/);

      // Humanized KO & EN copy verification
      assert.ok(widgetSrc.includes('의견 보내기'));
      assert.ok(widgetSrc.includes('Send feedback'));
      assert.ok(widgetSrc.includes('화면 캡처 함께 보내기'));
      assert.ok(widgetSrc.includes('Include screen capture'));
      assert.ok(widgetSrc.includes('오류 신고'));
      assert.ok(widgetSrc.includes('개선 제안'));
      assert.ok(widgetSrc.includes('기타'));
      assert.ok(widgetSrc.includes('불편하거나 어색한 점을 편하게 적어 주세요.'));
      assert.ok(widgetSrc.includes("Tell us what felt off or what you'd like improved."));
      assert.ok(
        widgetSrc.includes(
          '계정 이메일·이름, 현재 경로, 화면 캡처, 화면 크기, 기기 정보, 앱 버전, 최근 오류 기록 최대 20건이 함께 전달돼요.'
        )
      );
      assert.ok(
        widgetSrc.includes(
          'Your account email and name, current route, screen capture, viewport, device info, app version, and up to 20 recent error lines are sent.'
        )
      );
      assert.ok(
        widgetSrc.includes(
          '계정 이메일·이름, 현재 경로, 화면 크기, 기기 정보, 앱 버전, 최근 오류 기록 최대 20건이 전달돼요. 화면 캡처는 위 스위치를 켤 때만 담겨요.'
        )
      );
      assert.ok(
        widgetSrc.includes(
          'Your account email and name, current route, viewport, device info, app version, and up to 20 recent error lines are sent. Screen capture is added only when the switch above is on.'
        )
      );
      assert.ok(
        widgetSrc.includes(
          '로그인하지 않은 상태라 이메일과 이름은 보내지 않아요. 현재 경로, 화면 캡처, 화면 크기, 기기 정보, 앱 버전, 최근 오류 기록 최대 20건이 함께 전달돼요.'
        )
      );
      assert.ok(
        widgetSrc.includes(
          'Without signing in, your email and name are not sent. Current route, screen capture, viewport, device info, app version, and up to 20 recent error lines are sent.'
        )
      );
      assert.ok(
        widgetSrc.includes(
          '로그인하지 않은 상태라 이메일과 이름은 보내지 않아요. 현재 경로, 화면 크기, 기기 정보, 앱 버전, 최근 오류 기록 최대 20건이 전달돼요. 화면 캡처는 위 스위치를 켤 때만 담겨요.'
        )
      );
      assert.ok(
        widgetSrc.includes(
          'Without signing in, your email and name are not sent. Current route, viewport, device info, app version, and up to 20 recent error lines are sent. Screen capture is added only when the switch above is on.'
        )
      );
      assert.ok(widgetSrc.includes('accountKey !== SIGNED_OUT_ACCOUNT_KEY'));
      assert.ok(widgetSrc.includes('의견을 잘 받았어요. 꼼꼼히 확인해 볼게요.'));
      assert.ok(widgetSrc.includes("Got it. We'll take a close look."));

      // Humanizer forbidden jargon / AI cliché guardrails
      for (const forbidden of [
        '오류 로그',
        '모달',
        '누끼',
        'FHD',
        '원천 차단',
        '파편화된',
        'effortlessly',
        'seamless',
        'leverage',
      ]) {
      assert.ok(
        !widgetSrc.includes(forbidden),
        `CbtFloatingCloudWidget.tsx must not include forbidden copy "${forbidden}"`
      );
      }
    });

    it('snaps feedback button positions to the nearest side edge, migrates v1 storage, and requires a 350ms touch hold', () => {
      const mobileBounds = {
        viewportWidth: 411,
        viewportHeight: 846,
        buttonWidth: 88,
        buttonHeight: 44,
      };

      assert.deepEqual(snapCloudPositionToNearestEdge({ x: 140, y: 320 }, mobileBounds), {
        x: 8,
        y: 320,
      });
      assert.deepEqual(snapCloudPositionToNearestEdge({ x: 240, y: 320 }, mobileBounds), {
        x: 411 - 88 - 8,
        y: 320,
      });
      // Exact midpoint snaps to the left edge
      assert.deepEqual(snapCloudPositionToNearestEdge({ x: 161.5, y: 999 }, mobileBounds), {
        x: 8,
        y: 846 - 44 - 86,
      });

      assert.deepEqual(snapCloudRatioToEdge({ xRatio: 0.42, yRatio: 0.65 }), {
        xRatio: 0,
        yRatio: 0.65,
      });
      assert.deepEqual(snapCloudRatioToEdge({ xRatio: 0.5, yRatio: 0.2 }), {
        xRatio: 0,
        yRatio: 0.2,
      });
      assert.deepEqual(snapCloudRatioToEdge({ xRatio: 0.51, yRatio: 1.4 }), {
        xRatio: 1,
        yRatio: 1,
      });

      assert.equal(isTouchHoldReady(1000, 1349), false);
      assert.equal(isTouchHoldReady(1000, 1350), true);
      assert.equal(isTouchHoldReady(1000, 1500), true);
      assert.equal(isTouchHoldReady(Number.NaN, 1500), false);
      const down = { atMs: 1000, x: 100, y: 100 };
      assert.equal(isTouchTapRelease(down, { atMs: 1080, x: 102, y: 101 }), true);
      // A swipe whose moves never arrived, and a hold whose timer ran late.
      assert.equal(isTouchTapRelease(down, { atMs: 1080, x: 190, y: 40 }), false);
      assert.equal(isTouchTapRelease(down, { atMs: 1400, x: 100, y: 100 }), false);
      assert.equal(isTouchTapRelease(down, { atMs: Number.NaN, x: 100, y: 100 }), false);

      const removed: string[] = [];
      migrateLegacyCloudPositionStorage({
        removeItem: (key: string) => {
          removed.push(key);
        },
      });
      assert.deepEqual(removed, [LEGACY_CLOUD_POSITION_STORAGE_KEY]);

      const widgetSrc = readText('src/components/CbtFloatingCloudWidget.tsx');
      assert.match(widgetSrc, /migrateLegacyCloudPositionStorage/);
      assert.match(widgetSrc, /snapCloudPositionToNearestEdge/);
      assert.match(widgetSrc, /snapCloudRatioToEdge/);
      assert.match(widgetSrc, /TOUCH_HOLD_DELAY_MS/);
      // A slow phone may run the hold timer late: the time of the touch itself decides.
      assert.match(widgetSrc, /downAtMs: event\.timeStamp/);
      assert.match(widgetSrc, /!isTouchHoldReady\(session\.downAtMs, event\.timeStamp\)/);
      assert.match(widgetSrc, /data-first-guide-visible/);
      assert.match(widgetSrc, /--first-guide-strip-h/);
    });
  });

  describe('fast instant capture, off-screen filtering, and multi-image attachments', () => {
    it('exports MAX_EXTRA_FEEDBACK_ATTACHMENTS=3, DOM_CAPTURE_TIMEOUT_MS=1400, captureInstantViewportSnapshot, and compressImageFileToDataUrl', async () => {
      assert.equal(MAX_EXTRA_FEEDBACK_ATTACHMENTS, 3);
      assert.equal(DOM_CAPTURE_TIMEOUT_MS, 1400);
      assert.equal(typeof captureInstantViewportSnapshot, 'function');
      assert.equal(typeof compressImageFileToDataUrl, 'function');
      assert.equal(typeof captureAppViewportScreenshot, 'function');

      // Graceful non-browser behavior (never throws)
      const instant = captureInstantViewportSnapshot();
      assert.equal(instant.dataUrl, null);
      assert.equal(instant.warning, 'capture_unavailable_in_non_browser_env');

      const compressed = await compressImageFileToDataUrl(new Blob(['hello'], { type: 'image/png' }));
      assert.equal(compressed, null);
    });

    it('skips off-screen repeating list cards outside viewport while retaining visible list cards', () => {
      const makeCard = (cls: string, rect: { top: number; bottom: number; left: number; right: number }) =>
        ({
          nodeType: 1,
          tagName: 'DIV',
          getAttribute: () => null,
          classList: { contains: (name: string) => name === cls },
          getBoundingClientRect: () => rect,
        }) as unknown as Node;

      assert.equal(
        shouldIncludeNodeInCapture(
          makeCard('hig-wardrobe-card', { top: 1200, bottom: 1420, left: 12, right: 180 })
        ),
        false
      );
      assert.equal(
        shouldIncludeNodeInCapture(
          makeCard('studio-garment-tile', { top: -300, bottom: -120, left: 12, right: 160 })
        ),
        false
      );
      assert.equal(
        shouldIncludeNodeInCapture(
          makeCard('hig-wardrobe-card', { top: 120, bottom: 320, left: 12, right: 180 })
        ),
        true
      );
      assert.equal(
        shouldIncludeNodeInCapture(
          makeCard('studio-garment-tile', { top: 640, bottom: 800, left: 20, right: 150 })
        ),
        true
      );
    });

    it('uses zero-HTTP-refetch visible image cache, 1x scale, object-fit composite, and 1400ms timeout in screenCaptureService.ts', () => {
      const serviceSrc = readText('src/utils/screenCaptureService.ts');

      assert.match(serviceSrc, /export const MAX_EXTRA_FEEDBACK_ATTACHMENTS = 3;/);
      assert.match(serviceSrc, /export const DOM_CAPTURE_TIMEOUT_MS = 1400;/);
      assert.match(serviceSrc, /export function captureInstantViewportSnapshot\(\): ScreenCaptureResult/);
      assert.match(serviceSrc, /export async function compressImageFileToDataUrl\(file: Blob \| File\)/);
      assert.match(serviceSrc, /onInstantPreview\?\.\(instant\)/);
      assert.match(serviceSrc, /Math\.min\(1,\s*MAX_CAPTURE_WIDTH_PX \/ viewportW\)/);
      assert.match(serviceSrc, /drawMediaRespectingObjectFit/);
      assert.match(serviceSrc, /objectFit === 'cover'/);
      assert.match(serviceSrc, /objectFit === 'contain'/);
      assert.match(serviceSrc, /buildVisibleSameOriginImageCache/);
      assert.match(serviceSrc, /MAX_INLINED_CAPTURE_IMAGES = 24/);
      assert.match(serviceSrc, /URL\.revokeObjectURL\(objectUrl\)/);
    });

    it('wires instant preview, multi-image attachments payload, clipboard paste, and glass add button in CbtFloatingCloudWidget', () => {
      const widgetSrc = readText('src/components/CbtFloatingCloudWidget.tsx');
      const cssSrc = readText('src/components/CbtFloatingCloudWidget.css');

      assert.match(widgetSrc, /onInstantPreview:\s*\(instant\)\s*=>/);
      assert.match(widgetSrc, /MAX_EXTRA_FEEDBACK_ATTACHMENTS/);
      assert.match(widgetSrc, /compressImageFileToDataUrl/);
      assert.match(widgetSrc, /attachments:\s*extraImages\.map\(\(item\)\s*=>\s*item\.dataUrl\)/);
      assert.match(widgetSrc, /onPaste=\{handleSheetPaste\}/);
      assert.match(widgetSrc, /window\.addEventListener\('paste',\s*handleWindowPaste\)/);
      assert.match(widgetSrc, /type="file"[\s\S]*?accept="image\/\*"[\s\S]*?multiple/);
      assert.match(widgetSrc, /다른 이미지 추가/);
      assert.match(widgetSrc, /Add extra images/);
      assert.match(widgetSrc, /클립보드 붙여넣기 가능/);
      assert.match(widgetSrc, /Paste supported/);
      assert.match(widgetSrc, /expandedPreviewUrl/);
      assert.match(widgetSrc, /useState\(false\)/);
      assert.match(widgetSrc, /handleToggleIncludeScreenshot/);
      assert.match(widgetSrc, /triggerViewportCapture\(\)/);
      const openStart = widgetSrc.indexOf('const openFeedbackSheet = useCallback');
      const openEnd = widgetSrc.indexOf('}, []);', openStart);
      const openBody = widgetSrc.slice(openStart, openEnd);
      assert.ok(openBody.includes('setIncludeScreenshot(false)'));
      assert.equal(openBody.includes('captureAppViewportScreenshot'), false);

      // Glass-synced add button and 56x56px thumbnail strip CSS
      assert.match(cssSrc, /\.cbt-extra-thumb-item\s*\{[\s\S]*?width:\s*56px;[\s\S]*?height:\s*56px;/);
      assert.match(cssSrc, /\.cbt-extra-add-btn\s*\{[\s\S]*?min-height:\s*56px;[\s\S]*?var\(--hig-nav-bg-opacity/);
      assert.match(cssSrc, /\.cbt-extra-add-btn\s*\{[\s\S]*?backdrop-filter:\s*blur\(var\(--hig-overlay-blur,\s*8px\)\);/);
    });

    it('supports ?att= multi-image attachment preview buttons and Blob lightbox in AdminCbtFeedbackPanel.tsx', () => {
      const adminSrc = readText('src/components/admin/AdminCbtFeedbackPanel.tsx');

      assert.match(adminSrc, /readonly attachmentCount\?: number;/);
      assert.match(adminSrc, /readonly attachmentKeys\?: readonly string\[\];/);
      assert.match(adminSrc, /readonly attachment_keys\?: readonly string\[\];/);
      assert.match(adminSrc, /function getExtraAttachmentCount\(report: CbtFeedbackReport\): number/);
      assert.match(adminSrc, /\$\{baseUrl\}\?att=\$\{attachmentIndex\}/);
      assert.match(adminSrc, /data-cbt-attachment-btn=/);
      assert.match(adminSrc, /추가 이미지 \$\{idx \+ 1\}/);
      assert.match(adminSrc, /Image \$\{idx \+ 1\}/);
      assert.ok(
        adminSrc.split('\n').length <= 800,
        'AdminCbtFeedbackPanel.tsx must remain <= 800 lines'
      );
    });

    it('dispatches ainvtry:before-screenshot and respects object-fit cover/contain during captureInstantViewportSnapshot', () => {
      const prevWindow = globalThis.window;
      const prevDocument = globalThis.document;
      const dispatched: string[] = [];
      const drawCalls: number[][] = [];

      const mockCoverImg = {
        nodeType: 1,
        tagName: 'IMG',
        complete: true,
        naturalWidth: 400,
        naturalHeight: 200,
        getAttribute: () => '/seed/cover.webp',
        classList: { contains: () => false },
        closest: () => null,
        getBoundingClientRect: () => ({ left: 10, top: 20, width: 100, height: 100, right: 110, bottom: 120 }),
        _fit: 'cover',
      };
      const mockContainImg = {
        nodeType: 1,
        tagName: 'IMG',
        complete: true,
        naturalWidth: 200,
        naturalHeight: 100,
        getAttribute: () => '/seed/contain.webp',
        classList: { contains: () => false },
        closest: () => null,
        getBoundingClientRect: () => ({ left: 10, top: 140, width: 100, height: 100, right: 110, bottom: 240 }),
        _fit: 'contain',
      };

      const makeCanvas = () => {
        const ctx = {
          fillStyle: '',
          globalAlpha: 1,
          imageSmoothingEnabled: true,
          imageSmoothingQuality: 'high',
          fillRect() {},
          scale() {},
          save() {},
          restore() {},
          beginPath() {},
          rect() {},
          clip() {},
          drawImage(_src: unknown, ...nums: number[]) {
            if (_src === mockCoverImg || _src === mockContainImg) {
              drawCalls.push(nums);
            }
          },
        };
        return {
          width: 0,
          height: 0,
          getContext: () => ctx,
          toDataURL: (mime: string) =>
            mime === 'image/webp' ? 'data:image/webp;base64,UklGRh4AAABXRUJQ' : 'data:image/jpeg;base64,/9j/',
        };
      };

      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        writable: true,
        value: {
          innerWidth: 390,
          innerHeight: 844,
          location: { href: 'https://ainvtry.com/', origin: 'https://ainvtry.com' },
          dispatchEvent: (ev: Event) => {
            dispatched.push(ev.type);
            return true;
          },
          getComputedStyle: (el: { _fit?: string }) => ({
            backgroundColor: '#ffffff',
            display: 'block',
            visibility: 'visible',
            opacity: '1',
            objectFit: el?._fit || 'fill',
            objectPosition: '50% 50%',
          }),
        },
      });
      Object.defineProperty(globalThis, 'document', {
        configurable: true,
        writable: true,
        value: {
          body: {},
          documentElement: { clientWidth: 390, clientHeight: 844, getAttribute: () => 'light' },
          createElement: () => makeCanvas(),
          querySelectorAll: () => [mockCoverImg, mockContainImg],
        },
      });

      try {
        const res = captureInstantViewportSnapshot();
        assert.deepEqual(dispatched, [BEFORE_SCREENSHOT_EVENT]);
        assert.equal(res.dataUrl, 'data:image/webp;base64,UklGRh4AAABXRUJQ');
        assert.equal(res.width, 390);
        assert.equal(res.height, 844);
        assert.equal(drawCalls.length, 2);
        // cover: 400x200 into 100x100 => center crop sx=100, sy=0, sw=200, sh=200
        assert.deepEqual(drawCalls[0], [100, 0, 200, 200, 10, 20, 100, 100]);
        // contain: 200x100 into 100x100 => letterbox rw=100, rh=50 at dy=140+25=165
        assert.deepEqual(drawCalls[1], [0, 0, 200, 100, 10, 165, 100, 50]);
      } finally {
        Object.defineProperty(globalThis, 'window', { value: prevWindow, configurable: true, writable: true });
        Object.defineProperty(globalThis, 'document', { value: prevDocument, configurable: true, writable: true });
      }
    });

    it('always revokes object URLs in compressImageFileToDataUrl even on decode failure', async () => {
      const prevWindow = globalThis.window;
      const prevDocument = globalThis.document;
      const prevImage = globalThis.Image;
      const prevCreateBitmap = globalThis.createImageBitmap;
      const prevCreateObj = URL.createObjectURL;
      const prevRevokeObj = URL.revokeObjectURL;

      const revoked: string[] = [];
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        writable: true,
        value: { setTimeout, clearTimeout },
      });
      Object.defineProperty(globalThis, 'document', {
        configurable: true,
        writable: true,
        value: { documentElement: { getAttribute: () => 'light' } },
      });
      Object.defineProperty(globalThis, 'createImageBitmap', {
        configurable: true,
        writable: true,
        value: undefined,
      });
      Object.defineProperty(globalThis, 'Image', {
        configurable: true,
        writable: true,
        value: class MockImage {
          decoding = '';
          onerror: (() => void) | null = null;
          set src(_val: string) {
            queueMicrotask(() => this.onerror?.());
          }
        },
      });
      URL.createObjectURL = () => 'blob:mock-upload-1';
      URL.revokeObjectURL = (url: string) => {
        revoked.push(url);
      };

      try {
        const result = await compressImageFileToDataUrl(new Blob(['bad-bytes'], { type: 'image/png' }));
        assert.equal(result, null);
        assert.deepEqual(revoked, ['blob:mock-upload-1']);
      } finally {
        URL.createObjectURL = prevCreateObj;
        URL.revokeObjectURL = prevRevokeObj;
        Object.defineProperty(globalThis, 'Image', { value: prevImage, configurable: true, writable: true });
        Object.defineProperty(globalThis, 'createImageBitmap', { value: prevCreateBitmap, configurable: true, writable: true });
        Object.defineProperty(globalThis, 'window', { value: prevWindow, configurable: true, writable: true });
        Object.defineProperty(globalThis, 'document', { value: prevDocument, configurable: true, writable: true });
      }
    });
  });

  describe('draft preservation and dialog keyboard focus', () => {
    it('keeps added images when closing and reopening the sheet and clears them on successful send', () => {
      const widgetSrc = readText('src/components/CbtFloatingCloudWidget.tsx');

      const closeStart = widgetSrc.indexOf('const closeSheet = useCallback');
      const closeEnd = widgetSrc.indexOf('}, []);', closeStart);
      assert.ok(closeStart >= 0 && closeEnd > closeStart);
      const closeBody = widgetSrc.slice(closeStart, closeEnd);
      assert.equal(closeBody.includes('setExtraImages('), false);
      assert.equal(closeBody.includes('extraImagesRef.current = []'), false);
      assert.equal(closeBody.includes('setIsProcessingImages(false)'), false);

      const openStart = widgetSrc.indexOf('const openFeedbackSheet = useCallback');
      const openEnd = widgetSrc.indexOf('}, []);', openStart);
      assert.ok(openStart >= 0 && openEnd > openStart);
      const openBody = widgetSrc.slice(openStart, openEnd);
      assert.equal(openBody.includes('setExtraImages('), false);
      assert.equal(openBody.includes('extraImagesRef.current = []'), false);
      assert.equal(openBody.includes('setIsProcessingImages(false)'), false);

      const submitStart = widgetSrc.indexOf('const handleSubmit = async');
      const submitEnd = widgetSrc.indexOf('if (isEmbedded) {', submitStart);
      assert.ok(submitStart >= 0 && submitEnd > submitStart);
      const submitBody = widgetSrc.slice(submitStart, submitEnd);
      assert.ok(submitBody.includes('extraImagesRef.current = [];'));
      assert.ok(submitBody.includes('setExtraImages([]);'));
    });

    it('uses useModalA11y for the sheet and enlarged picture, labels the preview dialog, and restores focus to the button', () => {
      const widgetSrc = readText('src/components/CbtFloatingCloudWidget.tsx');
      const cssSrc = readText('src/components/CbtFloatingCloudWidget.css');

      assert.match(widgetSrc, /import\s*\{\s*useModalA11y\s*\}\s*from\s*'\.\.\/hooks\/useModalA11y\.ts';/);
      assert.match(
        widgetSrc,
        /useModalA11y\(\{\s*open:\s*isOpen,\s*containerRef:\s*sheetRef,\s*onClose:\s*closeSheet,\s*closeDisabled:\s*submitting,\s*paused:\s*Boolean\(expandedPreviewUrl\),\s*\}\);/
      );
      assert.match(
        widgetSrc,
        /useModalA11y\(\{\s*open:\s*Boolean\(expandedPreviewUrl\),\s*containerRef:\s*lightboxRef,\s*onClose:\s*closePreviewLightbox,\s*initialFocusRef:\s*lightboxCloseRef,\s*\}\);/
      );
      assert.doesNotMatch(widgetSrc, /addEventListener\('keydown'/);

      assert.match(
        widgetSrc,
        /ref=\{lightboxRef\}\s*className="cbt-preview-lightbox"\s*role="dialog"\s*aria-modal="true"\s*aria-label=\{previewLabel\}\s*tabIndex=\{-1\}/
      );
      assert.match(
        widgetSrc,
        /ref=\{lightboxCloseRef\}\s*type="button"\s*className="cbt-preview-lightbox-close"/
      );
      assert.match(widgetSrc, /openedFromFabRef\.current\s*=\s*true;/);
      assert.match(widgetSrc, /if\s*\(!isOpenRef\.current\)\s*\{\s*openedFromFabRef\.current\s*=\s*false;\s*\}/);
      assert.match(widgetSrc, /fabRef\.current\?\.focus\(\{\s*preventScroll:\s*true\s*\}\);/);

      assert.match(cssSrc, /\.cbt-preview-lightbox\s*\{[\s\S]*?outline:\s*none;/);
      assert.match(cssSrc, /\.cbt-preview-lightbox-close:focus-visible\s*\{[\s\S]*?outline:\s*2px solid #f5f5f7;/);
    });

    it('binds draft state and async replies to the active account id, or email and role, distinct from signed out', () => {
      const widgetSrc = readText('src/components/CbtFloatingCloudWidget.tsx');
      assert.match(widgetSrc, /const SIGNED_OUT_ACCOUNT_KEY = 'signed-out';/);
      assert.match(widgetSrc, /const accountKey = resolveAccountKey\(user\);/);

      const fnStart = widgetSrc.indexOf('const SIGNED_OUT_ACCOUNT_KEY =');
      const fnEnd = widgetSrc.indexOf('function isFeedbackSavedResponse', fnStart);
      assert.ok(fnStart >= 0 && fnEnd > fnStart);
      const jsFn = widgetSrc
        .slice(fnStart, fnEnd)
        .replace(": CbtFloatingCloudWidgetProps['user']", '')
        .replace('): string {', ') {');
      const resolveAccountKey = new Function(`${jsFn}; return resolveAccountKey;`)() as (
        u: { id?: string | number; email?: string; role?: string } | null | undefined
      ) => string;

      assert.equal(resolveAccountKey(null), 'signed-out');
      assert.equal(resolveAccountKey(undefined), 'signed-out');
      assert.equal(resolveAccountKey({}), 'signed-out');
      assert.notEqual(
        resolveAccountKey({ email: 'admin@example.com', role: 'admin' }),
        resolveAccountKey(null)
      );
      assert.equal(
        resolveAccountKey({ email: ' Admin@Example.com ', role: 'Admin' }),
        resolveAccountKey({ email: 'admin@example.com', role: 'admin' })
      );
      assert.notEqual(
        resolveAccountKey({ email: 'admin@example.com', role: 'admin' }),
        resolveAccountKey({ email: 'admin@example.com', role: 'member' })
      );
      assert.equal(resolveAccountKey({ id: 42 }), 'id:42');
      assert.notEqual(resolveAccountKey({ id: 'signed-out' }), resolveAccountKey(null));

      assert.match(widgetSrc, /if \(accountKeyRef\.current === accountKey\) return;/);
      assert.match(
        widgetSrc,
        /accountEpochRef\.current \+= 1;[\s\S]*?extraImagesRef\.current = \[\];[\s\S]*?setExtraImages\(\[\]\);[\s\S]*?setMessage\(''\);[\s\S]*?setSubmitError\(null\);/
      );

      const appendStart = widgetSrc.indexOf('const appendImageFiles = useCallback');
      const appendEnd = widgetSrc.indexOf('const handleFileInputChange =', appendStart);
      assert.ok(appendStart >= 0 && appendEnd > appendStart);
      const appendBody = widgetSrc.slice(appendStart, appendEnd);
      assert.match(appendBody, /const epoch = accountEpochRef\.current;/);
      assert.match(appendBody, /!mountedRef\.current \|\| accountEpochRef\.current !== epoch/);
      assert.match(appendBody, /mountedRef\.current && accountEpochRef\.current === epoch/);

      const captureStart = widgetSrc.indexOf('const triggerViewportCapture = useCallback');
      const captureEnd = widgetSrc.indexOf('const handleToggleIncludeScreenshot =', captureStart);
      assert.ok(captureStart >= 0 && captureEnd > captureStart);
      const captureBody = widgetSrc.slice(captureStart, captureEnd);
      assert.match(captureBody, /const epoch = accountEpochRef\.current;/);
      assert.match(captureBody, /accountEpochRef\.current !== epoch/);

      const submitStart = widgetSrc.indexOf('const handleSubmit = async');
      const submitEnd = widgetSrc.indexOf('if (isEmbedded) {', submitStart);
      assert.ok(submitStart >= 0 && submitEnd > submitStart);
      const submitBody = widgetSrc.slice(submitStart, submitEnd);
      assert.match(submitBody, /const epoch = accountEpochRef\.current;/);
      assert.ok((submitBody.match(/!mountedRef\.current \|\| accountEpochRef\.current !== epoch/g) ?? []).length >= 3);
      assert.ok((submitBody.match(/mountedRef\.current && accountEpochRef\.current === epoch/g) ?? []).length >= 2);
    });

    it('a capture that ends after sending changes neither the draft nor its key', () => {
      const widgetSrc = readText('src/components/CbtFloatingCloudWidget.tsx');
      const submitStart = widgetSrc.indexOf('const handleSubmit = async');
      const submitBody = widgetSrc.slice(submitStart, widgetSrc.indexOf('if (isEmbedded) {', submitStart));
      const cancelAt = submitBody.indexOf('captureSeqRef.current += 1;');
      assert.ok(cancelAt > 0 && cancelAt < submitBody.indexOf('const draftSignature'));
      assert.equal(widgetSrc.includes('Math.random().toString(36).slice(2, 12)'), false);
    });

    it('counts feedback as sent only when JSON matches POST /cbt/feedback success fields', () => {
      const widgetSrc = readText('src/components/CbtFloatingCloudWidget.tsx');
      const apiSrc = readText('server/api.js');

      const routeStart = apiSrc.indexOf("router.post('/cbt/feedback'");
      const routeEnd = apiSrc.indexOf("router.get('/admin/cbt-feedback/batch'", routeStart);
      assert.ok(routeStart >= 0 && routeEnd > routeStart);
      const routeBody = apiSrc.slice(routeStart, routeEnd);
      assert.match(routeBody, /res\.status\(result\.duplicate \? 200 : 201\)\.json\(\{\s*ok:\s*true,\s*id:\s*result\.id,\s*notifiedImmediately:\s*result\.notifiedImmediately,\s*attachmentCount:\s*result\.attachmentCount \?\? 0,/);

      assert.match(widgetSrc, /function isFeedbackSavedResponse\(body: unknown\): boolean/);
      assert.match(widgetSrc, /data\.ok === true/);
      assert.match(widgetSrc, /typeof data\.id === 'number' &&[\s\S]*?Number\.isInteger\(data\.id\) &&[\s\S]*?data\.id > 0/);
      assert.match(widgetSrc, /typeof data\.notifiedImmediately === 'boolean'/);
      assert.match(widgetSrc, /typeof data\.attachmentCount === 'number' &&[\s\S]*?Number\.isInteger\(data\.attachmentCount\) &&[\s\S]*?data\.attachmentCount >= 0/);

      const submitStart = widgetSrc.indexOf('const handleSubmit = async');
      const submitEnd = widgetSrc.indexOf('if (isEmbedded) {', submitStart);
      assert.ok(submitStart >= 0 && submitEnd > submitStart);
      const submitBody = widgetSrc.slice(submitStart, submitEnd);
      assert.match(submitBody, /body = await response\.json\(\);/);
      assert.match(submitBody, /if \(!isFeedbackSavedResponse\(body\)\)/);
      assert.ok(
        submitBody.indexOf('if (!isFeedbackSavedResponse(body))') < submitBody.indexOf("setMessage('')"),
        'must validate server response fields before clearing the draft'
      );
      assert.ok(
        submitBody.includes('지금은 의견을 보내지 못했어요. 잠시 후 다시 눌러 주세요.') &&
          submitBody.includes("Couldn't send your feedback right now. Please try again.")
      );
    });

    it('isolates recent error diagnostics per known member key, drops unattributed lines, and clears on account change', () => {
      // Errors recorded with an explicit member key stay scoped to that member.
      setDiagnosticsAccountKey('id:1');
      recordDiagnosticEntry({ kind: 'error', message: 'Member A error', accountKey: 'id:1' });
      assert.equal(getRecentDiagnostics('id:1').length, 1);
      assert.equal(getRecentDiagnostics('id:2').length, 0);
      assert.equal(getRecentDiagnostics('signed-out').length, 0);

      // Lines without a known member key are dropped instead of filed under the active account.
      recordDiagnosticEntry({ kind: 'error', message: 'Unattributed error' });
      recordDiagnosticEntry({ kind: 'error', message: 'Blank owner error', accountKey: '   ' });
      assert.deepEqual(
        getRecentDiagnostics('id:1').map((e) => e.message),
        ['Member A error']
      );
      assert.equal(getRecentDiagnostics('').length, 0);

      // Calling with the same account key keeps existing entries.
      setDiagnosticsAccountKey('id:1');
      assert.equal(getRecentDiagnostics('id:1').length, 1);

      // Explicit owner tags ensure only lines of the present account key are returned.
      recordDiagnosticEntry({ kind: 'error', message: 'Late B error', accountKey: 'id:2' });
      assert.deepEqual(
        getRecentDiagnostics('id:1').map((e) => e.message),
        ['Member A error']
      );
      assert.deepEqual(
        getRecentDiagnostics('id:2').map((e) => e.message),
        ['Late B error']
      );

      // Signing out empties the ring buffer.
      setDiagnosticsAccountKey('signed-out');
      assert.equal(getRecentDiagnostics('id:1').length, 0);
      assert.equal(getRecentDiagnostics('id:2').length, 0);
      assert.equal(getRecentDiagnostics('signed-out').length, 0);

      // Signing in after a guest error empties guest errors too.
      recordDiagnosticEntry({ kind: 'error', message: 'Guest error', accountKey: 'signed-out' });
      assert.equal(getRecentDiagnostics('signed-out').length, 1);
      setDiagnosticsAccountKey('id:2');
      assert.equal(getRecentDiagnostics('signed-out').length, 0);
      assert.equal(getRecentDiagnostics('id:2').length, 0);

      const widgetSrc = readText('src/components/CbtFloatingCloudWidget.tsx');
      assert.match(widgetSrc, /setDiagnosticsAccountKey\(accountKey\);/);
      assert.match(widgetSrc, /recentErrors:\s*getRecentDiagnostics\(accountKey\),/);
      const effectStart = widgetSrc.indexOf('setDiagnosticsAccountKey(accountKey);');
      const guardStart = widgetSrc.indexOf('if (accountKeyRef.current === accountKey) return;');
      assert.ok(effectStart > 0 && guardStart > effectStart);
    });
  });

  describe('viewport sync frame fallback', () => {
    it('runs syncPositionToViewport after 200ms when no animation frame fires, cancels the rival wait, and cancels both on cleanup', () => {
      const widgetSrc = readText('src/components/CbtFloatingCloudWidget.tsx');
      const start = widgetSrc.indexOf('let scheduledRaf: number | null = null;');
      const declBlock = 'let scheduledRaf: number | null = null;\n    let scheduledTimer: number | null = null;';
      const cancelStart = widgetSrc.indexOf('const cancelScheduledSync = () => {');
      const cancelEnd = widgetSrc.indexOf('const scheduleSync = () => {', cancelStart);
      const scheduleEnd = widgetSrc.indexOf('\n    };\n', cancelEnd) + '\n    };'.length;
      const cleanupStart = widgetSrc.indexOf('return () => {', scheduleEnd);
      const cleanupEnd = widgetSrc.indexOf('window.clearInterval(guideTimer);', cleanupStart);
      assert.ok(
        start > 0 &&
          cancelStart > start &&
          cancelEnd > cancelStart &&
          scheduleEnd > cancelEnd &&
          cleanupStart > scheduleEnd &&
          cleanupEnd > cleanupStart
      );

      const snippet = [
        widgetSrc.slice(start, start + declBlock.length),
        widgetSrc.slice(cancelStart, scheduleEnd),
      ]
        .join('\n')
        .replaceAll(': number | null', '');
      const cleanupBody = widgetSrc.slice(cleanupStart + 'return () => {'.length, cleanupEnd);
      assert.match(cleanupBody, /cancelScheduledSync\(\);/);

      let nextId = 1;
      let syncCalls = 0;
      const frames = new Map<number, () => void>();
      const timers = new Map<number, { fn: () => void; ms: number }>();
      const cancelledFrames: number[] = [];
      const clearedTimers: number[] = [];
      const mockWindow = {
        requestAnimationFrame(fn: () => void) {
          const id = nextId++;
          frames.set(id, fn);
          return id;
        },
        cancelAnimationFrame(id: number) {
          cancelledFrames.push(id);
          frames.delete(id);
        },
        setTimeout(fn: () => void, ms: number) {
          const id = nextId++;
          timers.set(id, { fn, ms });
          return id;
        },
        clearTimeout(id: number) {
          clearedTimers.push(id);
          timers.delete(id);
        },
      };

      const { scheduleSync, cancelScheduledSync } = new Function(
        'window',
        'syncPositionToViewport',
        `${snippet}\nreturn { scheduleSync, cancelScheduledSync };`
      )(mockWindow, () => {
        syncCalls += 1;
      }) as { scheduleSync: () => void; cancelScheduledSync: () => void };

      // No frames fire: duplicate calls coalesce, then the 200ms timer places the button and cancels rAF.
      scheduleSync();
      scheduleSync();
      assert.equal(frames.size, 1);
      assert.equal(timers.size, 1);
      const [[timerId, timer]] = [...timers.entries()];
      const [[rafId]] = [...frames.entries()];
      assert.equal(timer.ms, 200);
      assert.equal(syncCalls, 0);

      timer.fn();
      timers.delete(timerId);
      assert.equal(syncCalls, 1);
      assert.deepEqual(cancelledFrames, [rafId]);
      assert.equal(frames.size, 0);

      // When a frame fires first, it places the button and cancels the pending 200ms timer.
      scheduleSync();
      const [[rafId2, frameFn2]] = [...frames.entries()];
      const [[timerId2]] = [...timers.entries()];
      frameFn2();
      frames.delete(rafId2);
      assert.equal(syncCalls, 2);
      assert.deepEqual(clearedTimers, [timerId2]);
      assert.equal(timers.size, 0);

      // Cleanup cancels both pending waits without running sync.
      scheduleSync();
      const [[rafId3]] = [...frames.entries()];
      const [[timerId3]] = [...timers.entries()];
      cancelScheduledSync();
      assert.equal(syncCalls, 2);
      assert.equal(frames.size, 0);
      assert.equal(timers.size, 0);
      assert.ok(cancelledFrames.includes(rafId3));
      assert.ok(clearedTimers.includes(timerId3));
    });
  });

  describe('calendar starting placement', () => {
    function loadPlacementResolver(mockDoc: unknown, mockWin: unknown, mockElCtor: unknown) {
      const widgetSrc = readText('src/components/CbtFloatingCloudWidget.tsx');
      const selectorsStart = widgetSrc.indexOf('const STAGE_BOTTOM_BAR_SELECTOR =');
      const selectorsEnd = widgetSrc.indexOf('function readPersistedRatioState()', selectorsStart);
      const logicStart = widgetSrc.indexOf('function collectVisibleCloudObstacles(');
      const logicEnd = widgetSrc.indexOf("const SIGNED_OUT_ACCOUNT_KEY = 'signed-out';", logicStart);
      assert.ok(selectorsStart > 0 && selectorsEnd > selectorsStart);
      assert.ok(logicStart > 0 && logicEnd > logicStart);

      const jsSource = [
        widgetSrc.slice(selectorsStart, selectorsEnd),
        widgetSrc.slice(logicStart, logicEnd),
      ]
        .join('\n')
        .replaceAll('(activeTab?: string): boolean', '(activeTab)')
        .replaceAll('viewportHeight: number,', 'viewportHeight,')
        .replaceAll('): ObstacleRect[] {', ') {')
        .replaceAll('const results: ObstacleRect[] = [];', 'const results = [];')
        .replaceAll('(el: Element, pad: number,', '(el, pad,')
        .replaceAll('x: number,', 'x,')
        .replaceAll('y: number,', 'y,')
        .replaceAll('edgeX: number,', 'edgeX,')
        .replaceAll('startY: number,', 'startY,')
        .replaceAll('minX: number,', 'minX,')
        .replaceAll('maxX: number,', 'maxX,')
        .replaceAll('maxY: number,', 'maxY,')
        .replaceAll('maxStepAside: number,', 'maxStepAside,')
        .replaceAll('bounds: ClampCloudBounds,', 'bounds,')
        .replaceAll('obstacles: readonly ObstacleRect[],', 'obstacles,')
        .replaceAll('obstacles: readonly ObstacleRect[]', 'obstacles')
        .replaceAll('ratio: CloudPositionRatio,', 'ratio,')
        .replaceAll('userChosen: boolean,', 'userChosen,')
        .replaceAll('activeTab?: string', 'activeTab')
        .replaceAll('): boolean {', ') {')
        .replaceAll('): number | null {', ') {')
        .replaceAll('): CloudPosition | null {', ') {')
        .replaceAll('): CloudPosition {', ') {')
        .replaceAll('const wholeScreen: ClampCloudBounds = {', 'const wholeScreen = {')
        .replaceAll('let blockerTop: number | null = null;', 'let blockerTop = null;');

      return new Function(
        'document',
        'window',
        'HTMLElement',
        'DEFAULT_CLOUD_MARGINS',
        'MAX_EDGE_STEP_ASIDE_PX',
        'resolveCloudPositionFromRatio',
        `${jsSource}\nreturn resolveObstacleSafeCloudPosition;`
      )(
        mockDoc,
        mockWin,
        mockElCtor,
        DEFAULT_CLOUD_MARGINS,
        72,
        resolveCloudPositionFromRatio
      ) as (
        ratio: { xRatio: number; yRatio: number },
        userChosen: boolean,
        bounds: {
          viewportWidth: number;
          viewportHeight: number;
          buttonWidth: number;
          buttonHeight: number;
          marginLeft: number;
          marginRight: number;
          marginTop: number;
          marginBottom: number;
        },
        activeTab?: string
      ) => { x: number; y: number };
    }

    function createMockEnv(
      items: ReadonlyArray<{
        selectors: readonly string[];
        rect: { left: number; top: number; right: number; bottom: number };
      }>
    ) {
      class MockEl {
        matched: Set<string>;
        rect: { left: number; top: number; right: number; bottom: number; width: number; height: number };
        constructor(
          selectors: readonly string[],
          rect: { left: number; top: number; right: number; bottom: number }
        ) {
          this.matched = new Set(selectors);
          this.rect = {
            ...rect,
            width: rect.right - rect.left,
            height: rect.bottom - rect.top,
          };
        }
        getAttribute() {
          return null;
        }
        matches(group: string) {
          return group
            .split(',')
            .map((s) => s.trim())
            .some((s) => this.matched.has(s));
        }
        getBoundingClientRect() {
          return this.rect;
        }
      }
      const elements = items.map((item) => new MockEl(item.selectors, item.rect));
      const mockDoc = {
        querySelector(group: string) {
          return elements.find((el) => el.matches(group)) ?? null;
        },
        querySelectorAll(group: string) {
          return elements.filter((el) => el.matches(group));
        },
      };
      const mockWin = {
        getComputedStyle() {
          return { display: 'block', visibility: 'visible', opacity: '1' };
        },
      };
      return { mockDoc, mockWin, MockEl };
    }

    const calBounds = {
      viewportWidth: 550,
      viewportHeight: 844,
      buttonWidth: 88,
      buttonHeight: 44,
      marginLeft: 30,
      marginRight: 30,
      marginTop: 56,
      marginBottom: 86,
    };

    const navObstacles = [
      {
        selectors: ['#floating-glass-tabbar'],
        rect: { left: 74, top: 768, right: 410, bottom: 832 },
      },
      {
        selectors: ['#floating-ai-chat-btn'],
        rect: { left: 418, top: 768, right: 482, bottom: 832 },
      },
    ];

    it('avoids calendar weekday header, entry day cells, tabs, and buttons on initial load while keeping other tabs unchanged', () => {
      const env = createMockEnv([
        ...navObstacles,
        {
          selectors: ['.hig-screen-container:not(.hig-outfits-screen):not(.hig-closet-screen) .hig-top-bar'],
          rect: { left: 18, top: 20, right: 532, bottom: 88 },
        },
        {
          selectors: ['.hig-screen-container:not(.hig-outfits-screen):not(.hig-closet-screen) .hig-sub-header-row'],
          rect: { left: 18, top: 108, right: 532, bottom: 148 },
        },
        {
          selectors: ['.hig-screen-container:not(.hig-outfits-screen):not(.hig-closet-screen) button'],
          rect: { left: 360, top: 356, right: 516, bottom: 400 },
        },
        {
          selectors: [
            '.hig-screen-container:not(.hig-outfits-screen):not(.hig-closet-screen) button',
            '.hig-screen-container [role="tab"]',
            '.hig-screen-container .cal-ed-seg-track',
          ],
          rect: { left: 18, top: 484, right: 532, bottom: 522 },
        },
        {
          selectors: [
            '.hig-screen-container .cal-ed-root',
            '.hig-screen-container .cal-ed-dow-grid',
          ],
          rect: { left: 18, top: 554, right: 532, bottom: 574 },
        },
        {
          selectors: [
            '.hig-screen-container:not(.hig-outfits-screen):not(.hig-closet-screen) button',
            '.hig-screen-container .cal-ed-day-cell.has-entry',
          ],
          rect: { left: 18, top: 586, right: 532, bottom: 900 },
        },
      ]);

      const resolve = loadPlacementResolver(env.mockDoc, env.mockWin, env.MockEl);
      const calendarPos = resolve(DEFAULT_CLOUD_POS_RATIO, false, calBounds, 'calendar');
      // Clears the weekday header (554-4), tabs (484-4), and picks right on tie.
      assert.deepEqual(calendarPos, { x: 432, y: 436 });

      // Non-calendar tabs keep their original selector set and left tie-break.
      const statsPos = resolve(DEFAULT_CLOUD_POS_RATIO, false, calBounds, 'stats');
      assert.deepEqual(statsPos, { x: 30, y: 538 });
    });

    it('falls back to the lower right corner above the navigation bar on calendar when no free spot exists', () => {
      const env = createMockEnv([
        ...navObstacles,
        {
          selectors: ['.hig-screen-container:not(.hig-outfits-screen):not(.hig-closet-screen) .hig-top-bar'],
          rect: { left: 18, top: 20, right: 532, bottom: 96 },
        },
        {
          selectors: ['.hig-screen-container:not(.hig-outfits-screen):not(.hig-closet-screen) .hig-sub-header-row'],
          rect: { left: 18, top: 108, right: 532, bottom: 160 },
        },
        {
          selectors: ['.hig-screen-container .cal-ed-attendance-info'],
          rect: { left: 18, top: 172, right: 532, bottom: 260 },
        },
        {
          selectors: ['.hig-screen-container:not(.hig-outfits-screen):not(.hig-closet-screen) button'],
          rect: { left: 18, top: 272, right: 532, bottom: 320 },
        },
        {
          selectors: ['.hig-screen-container .cal-ed-period-meta'],
          rect: { left: 18, top: 332, right: 532, bottom: 400 },
        },
        {
          selectors: ['.hig-screen-container .cal-ed-kpi-cluster'],
          rect: { left: 18, top: 412, right: 532, bottom: 470 },
        },
        {
          selectors: [
            '.hig-screen-container:not(.hig-outfits-screen):not(.hig-closet-screen) button',
            '.hig-screen-container [role="tab"]',
            '.hig-screen-container .cal-ed-seg-track',
          ],
          rect: { left: 18, top: 482, right: 532, bottom: 530 },
        },
        {
          selectors: [
            '.hig-screen-container .cal-ed-root',
            '.hig-screen-container .cal-ed-dow-grid',
          ],
          rect: { left: 18, top: 542, right: 532, bottom: 570 },
        },
        {
          selectors: [
            '.hig-screen-container:not(.hig-outfits-screen):not(.hig-closet-screen) button',
            '.hig-screen-container .cal-ed-day-cell.has-entry',
          ],
          rect: { left: 18, top: 582, right: 532, bottom: 900 },
        },
      ]);

      const resolve = loadPlacementResolver(env.mockDoc, env.mockWin, env.MockEl);
      const calendarPos = resolve(DEFAULT_CLOUD_POS_RATIO, false, calBounds, 'calendar');
      assert.deepEqual(calendarPos, { x: 432, y: 714 });
      assert.ok(calendarPos.y + calBounds.buttonHeight <= 768 - 4);

      // Other tabs keep their original lower-left fallback.
      const otherTabPos = resolve(DEFAULT_CLOUD_POS_RATIO, false, calBounds, 'outfits');
      assert.equal(otherTabPos.x, 30);
    });

    it('keeps a user-dragged position on calendar even over the weekday header', () => {
      const env = createMockEnv([
        ...navObstacles,
        {
          selectors: [
            '.hig-screen-container .cal-ed-root',
            '.hig-screen-container .cal-ed-dow-grid',
          ],
          rect: { left: 18, top: 520, right: 532, bottom: 540 },
        },
        {
          selectors: [
            '.hig-screen-container:not(.hig-outfits-screen):not(.hig-closet-screen) button',
            '.hig-screen-container .cal-ed-day-cell.has-entry',
          ],
          rect: { left: 18, top: 586, right: 532, bottom: 900 },
        },
      ]);

      const resolve = loadPlacementResolver(env.mockDoc, env.mockWin, env.MockEl);
      const draggedRatio = { xRatio: 0, yRatio: 0.7 };
      const expected = resolveCloudPositionFromRatio(draggedRatio, calBounds);
      assert.deepEqual(resolve(draggedRatio, true, calBounds, 'calendar'), expected);
    });

    it('passes activeTab to placement calls and defines calendar start obstacle selectors', () => {
      const widgetSrc = readText('src/components/CbtFloatingCloudWidget.tsx');
      const appSrc = readText('src/App.jsx');
      assert.match(appSrc, /<CbtFloatingCloudWidget[\s\S]*?activeTab=\{activeTab\}/);
      assert.match(widgetSrc, /const CALENDAR_START_OBSTACLE_SELECTOR = \[/);
      assert.match(widgetSrc, /'\.hig-screen-container \.cal-ed-dow-grid'/);
      assert.match(widgetSrc, /'\.hig-screen-container \.cal-ed-day-cell\.has-entry'/);
      assert.match(widgetSrc, /'\.hig-screen-container \[role="tab"\]'/);
      assert.match(
        widgetSrc,
        /function resolveObstacleSafeCloudPosition\(\s*ratio: CloudPositionRatio,\s*userChosen: boolean,\s*bounds: ClampCloudBounds,\s*activeTab\?: string\s*\)/
      );
      assert.match(
        widgetSrc,
        /resolveObstacleSafeCloudPosition\(\s*initialPersistedRef\.current!\.ratio,\s*initialPersistedRef\.current!\.userChosen,\s*getViewportBounds\(null, marginTop\),\s*activeTab\s*\)/
      );
      assert.match(
        widgetSrc,
        /resolveObstacleSafeCloudPosition\(\s*ratioRef\.current,\s*userChosenRef\.current,\s*getViewportBounds\(fabRef\.current, marginTop\),\s*activeTab\s*\)/
      );
    });
  });

  it('keeps the left edge at 0 and the right edge at 1, on any screen', () => {
    for (const [viewportWidth, viewportHeight] of [[390, 844], [1440, 900]]) {
      const bounds = { viewportWidth, viewportHeight, buttonWidth: 88, buttonHeight: 44 };
      assert.deepEqual(toCloudPositionRatio({ x: -999, y: -999 }, bounds), { xRatio: 0, yRatio: 0 });
      assert.equal(toCloudPositionRatio({ x: 9999, y: 9999 }, bounds).xRatio, 1);
    }
  });
});

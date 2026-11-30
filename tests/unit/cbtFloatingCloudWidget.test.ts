import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, it } from 'node:test';
import {
  BEFORE_SCREENSHOT_EVENT,
  CLOUD_POSITION_STORAGE_KEY,
  DEFAULT_CLOUD_POS_RATIO,
  DRAG_THRESHOLD_PX,
  MAX_DIAGNOSTICS_ENTRIES,
  OPEN_FEEDBACK_EVENT,
  clampCloudPosition,
  clearDiagnosticsForTests,
  getRecentDiagnostics,
  installDiagnosticsCollector,
  isDragExceeded,
  recordDiagnosticEntry,
  resolveCloudPositionFromRatio,
  scrubSecretText,
  shouldIncludeNodeInCapture,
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

    it('places default ratio (0.04, 0.42) in the clear middle-left stage column and round-trips across viewport resize', () => {
      assert.deepEqual(DEFAULT_CLOUD_POS_RATIO, { xRatio: 0.04, yRatio: 0.42 });
      const mobilePos = resolveCloudPositionFromRatio(DEFAULT_CLOUD_POS_RATIO, mobileBounds);
      assert.ok(mobilePos.x >= 8 && mobilePos.x <= 40);
      assert.ok(mobilePos.y >= 280 && mobilePos.y <= 400);

      const savedRatio = toCloudPositionRatio(mobilePos, mobileBounds);
      const desktopBounds = {
        viewportWidth: 1440,
        viewportHeight: 900,
        buttonWidth: 88,
        buttonHeight: 44,
      };
      const desktopPos = resolveCloudPositionFromRatio(savedRatio, desktopBounds);
      assert.ok(desktopPos.x >= 8 && desktopPos.x <= 120);
      assert.ok(desktopPos.y >= 300 && desktopPos.y <= 450);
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

    it('keeps a bounded 20-entry scrubbed ring buffer and returns immutable copies', () => {
      for (let i = 1; i <= 25; i += 1) {
        recordDiagnosticEntry({
          kind: i % 2 === 0 ? 'unhandledrejection' : 'error',
          message: `Error #${i} Bearer tok_${i}_very_secret_value`,
          source: `https://ainvtry.com/app.js?token=leak_${i}`,
          line: i,
        });
      }

      const entries = getRecentDiagnostics();
      assert.equal(entries.length, MAX_DIAGNOSTICS_ENTRIES);
      assert.match(entries[0].message, /^Error #6 Bearer \[REDACTED\]$/);
      assert.match(entries[19].message, /^Error #25 Bearer \[REDACTED\]$/);
      assert.equal(entries[19].source, 'https://ainvtry.com/app.js');
      assert.ok(!entries.some((e) => e.message.includes('very_secret_value')));

      // Verify immutability of returned snapshot
      entries.pop();
      assert.equal(getRecentDiagnostics().length, MAX_DIAGNOSTICS_ENTRIES);
    });

    it('attaches and cleans up window error and unhandledrejection listeners safely', () => {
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

        const captured = getRecentDiagnostics();
        assert.equal(captured.length, 2);
        assert.ok(!captured[0].message.includes('sk_test_123456789012345'));
        assert.equal(captured[0].source, 'https://ainvtry.com/bundle.js');
        assert.ok(!captured[1].message.includes('hunter2_secret'));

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
        /\.cbt-feedback-sheet\s*\{[\s\S]*?clamp\(0\.76,\s*calc\(var\(--hig-nav-bg-opacity,\s*0\.72\)\s*\+\s*0\.18\),\s*0\.98\)/
      );
      assert.match(
        css,
        /\.cbt-feedback-sheet\s*\{[\s\S]*?backdrop-filter:\s*blur\(var\(--hig-overlay-blur,\s*8px\)\)/
      );
      assert.match(
        css,
        /\[data-theme='dark'\]\s*\.cbt-feedback-sheet[\s\S]*?clamp\(0\.76,\s*calc\(var\(--hig-nav-bg-opacity,\s*0\.66\)\s*\+\s*0\.22\),\s*0\.98\)/
      );

      // Layering, drag physics, cute cloud motion, and reduced-motion guard
      assert.match(css, /z-index:\s*10100;/);
      assert.match(css, /z-index:\s*12500;/);
      assert.match(css, /touch-action:\s*none;/);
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

      assert.equal(BEFORE_SCREENSHOT_EVENT, 'ainvtry:before-screenshot');
      assert.equal(OPEN_FEEDBACK_EVENT, 'ainvtry:open-feedback');
      assert.equal(CLOUD_POSITION_STORAGE_KEY, 'ainventory_cbt_cloud_pos_v1');

      for (const [label, src] of [
        ['StudioThreeStageLayer.tsx', studioSrc],
        ['StoreThreeGachaStage.tsx', gachaSrc],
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
      assert.ok(widgetSrc.includes('현재 화면과 기기 정보가 함께 전달돼요.'));
      assert.ok(widgetSrc.includes('Current screen and device info are included automatically.'));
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
  });
});

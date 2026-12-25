import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  renderOotdShareCardPng,
  shareOrDownloadCardBlob,
} from '../../src/utils/ootdShareCard.ts';

const ROOT = path.resolve(process.cwd());

function saveDescriptor(target: object, key: PropertyKey): PropertyDescriptor | undefined {
  return Object.getOwnPropertyDescriptor(target, key);
}

function restoreDescriptor(
  target: object,
  key: PropertyKey,
  descriptor: PropertyDescriptor | undefined
): void {
  if (descriptor) {
    Object.defineProperty(target, key, descriptor);
  } else {
    Reflect.deleteProperty(target, key);
  }
}

describe('OOTD share card faults', () => {
  it('skips drawing the weather pill for blank or whitespace-only labels and trims valid labels', async () => {
    const cases: Array<{
      name: string;
      weatherLabel: string | undefined;
      showWeather: boolean;
      expectPill: boolean;
      expectText: string;
    }> = [
      {
        name: 'undefined label',
        weatherLabel: undefined,
        showWeather: true,
        expectPill: false,
        expectText: '',
      },
      {
        name: 'empty string',
        weatherLabel: '',
        showWeather: true,
        expectPill: false,
        expectText: '',
      },
      {
        name: 'spaces only',
        weatherLabel: '   ',
        showWeather: true,
        expectPill: false,
        expectText: '',
      },
      {
        name: 'tabs and newlines',
        weatherLabel: '\t\n  ',
        showWeather: true,
        expectPill: false,
        expectText: '',
      },
      {
        name: 'trimmed non-blank label',
        weatherLabel: '  맑음 18°C  ',
        showWeather: true,
        expectPill: true,
        expectText: '맑음 18°C',
      },
      {
        name: 'hidden when showWeather is false',
        weatherLabel: '맑음 18°C',
        showWeather: false,
        expectPill: false,
        expectText: '',
      },
    ];

    const origDocument = saveDescriptor(globalThis, 'document');
    try {
      for (const tc of cases) {
        const roundRectCalls: number[][] = [];
        const fillTextCalls: Array<[string, number, number]> = [];
        const fakeCtx = {
          fillStyle: '',
          strokeStyle: '',
          lineWidth: 0,
          font: '',
          textAlign: 'left',
          createLinearGradient: () => ({ addColorStop: () => undefined }),
          fillRect: () => undefined,
          beginPath: () => undefined,
          roundRect: (...args: number[]) => {
            roundRectCalls.push(args);
          },
          stroke: () => undefined,
          fill: () => undefined,
          arc: () => undefined,
          drawImage: () => undefined,
          measureText: (text: string) => ({ width: text.length * 14 }),
          fillText: (text: string, x: number, y: number) => {
            fillTextCalls.push([text, x, y]);
          },
        };
        const fakeCanvas = {
          width: 0,
          height: 0,
          getContext: () => fakeCtx,
          toBlob: (cb: (blob: Blob | null) => void) => {
            cb(new Blob(['png'], { type: 'image/png' }));
          },
        };
        Object.defineProperty(globalThis, 'document', {
          configurable: true,
          value: {
            createElement: (tag: string) => {
              assert.equal(tag, 'canvas');
              return fakeCanvas;
            },
          } as unknown as Document,
        });

        const blob = await renderOotdShareCardPng({
          ratio: '9:16',
          title: 'Today Look',
          weatherLabel: tc.weatherLabel,
          showWeather: tc.showWeather,
          showTags: false,
        });
        assert.ok(blob instanceof Blob, tc.name);

        const drewPill = roundRectCalls.some((args) => args[0] === 76 && args[1] === 76);
        const weatherDraw = fillTextCalls.find(([, x, y]) => x === 108 && y === 116);
        assert.equal(drewPill, tc.expectPill, `${tc.name}: pill rect mismatch`);
        assert.equal(
          weatherDraw?.[0] ?? '',
          tc.expectText,
          `${tc.name}: pill text mismatch`
        );
      }
    } finally {
      restoreDescriptor(globalThis, 'document', origDocument);
    }
  });

  it('returns cancelled on AbortError without triggering download fallback', async () => {
    const cases: Array<{
      name: string;
      mode: 'dom_abort' | 'plain_abort' | 'other_error' | 'cannot_share' | 'shared_ok';
      expected: 'shared' | 'downloaded' | 'cancelled';
      expectShareCalls: number;
      expectDownloadCalls: number;
    }> = [
      {
        name: 'DOMException AbortError',
        mode: 'dom_abort',
        expected: 'cancelled',
        expectShareCalls: 1,
        expectDownloadCalls: 0,
      },
      {
        name: 'plain AbortError object',
        mode: 'plain_abort',
        expected: 'cancelled',
        expectShareCalls: 1,
        expectDownloadCalls: 0,
      },
      {
        name: 'non-AbortError falls back to download',
        mode: 'other_error',
        expected: 'downloaded',
        expectShareCalls: 1,
        expectDownloadCalls: 1,
      },
      {
        name: 'canShare false falls back to download',
        mode: 'cannot_share',
        expected: 'downloaded',
        expectShareCalls: 0,
        expectDownloadCalls: 1,
      },
      {
        name: 'share resolves cleanly',
        mode: 'shared_ok',
        expected: 'shared',
        expectShareCalls: 1,
        expectDownloadCalls: 0,
      },
    ];

    const origNavigator = saveDescriptor(globalThis, 'navigator');
    const origDocument = saveDescriptor(globalThis, 'document');
    const origCreateObjectUrl = saveDescriptor(URL, 'createObjectURL');
    const origRevokeObjectUrl = saveDescriptor(URL, 'revokeObjectURL');
    const origSetTimeout = saveDescriptor(globalThis, 'setTimeout');

    try {
      for (const tc of cases) {
        let shareCalls = 0;
        let createObjectUrlCalls = 0;
        let downloadClicks = 0;

        Object.defineProperty(globalThis, 'navigator', {
          configurable: true,
          value: {
            canShare: () => tc.mode !== 'cannot_share',
            share: async () => {
              shareCalls += 1;
              if (tc.mode === 'dom_abort') {
                throw new DOMException('Share cancelled', 'AbortError');
              }
              if (tc.mode === 'plain_abort') {
                throw { name: 'AbortError', message: 'User dismissed' };
              }
              if (tc.mode === 'other_error') {
                throw new TypeError('Not supported');
              }
            },
          } as unknown as Navigator,
        });

        Object.defineProperty(globalThis, 'document', {
          configurable: true,
          value: {
            body: {
              appendChild: () => undefined,
              removeChild: () => undefined,
            },
            createElement: (tag: string) => {
              assert.equal(tag, 'a');
              return {
                href: '',
                download: '',
                click: () => {
                  downloadClicks += 1;
                },
              };
            },
          } as unknown as Document,
        });

        Object.defineProperty(URL, 'createObjectURL', {
          configurable: true,
          writable: true,
          value: () => {
            createObjectUrlCalls += 1;
            return 'blob:test-card';
          },
        });
        Object.defineProperty(URL, 'revokeObjectURL', {
          configurable: true,
          writable: true,
          value: () => undefined,
        });
        Object.defineProperty(globalThis, 'setTimeout', {
          configurable: true,
          writable: true,
          value: () => 0,
        });

        const result = await shareOrDownloadCardBlob(
          new Blob(['png'], { type: 'image/png' }),
          'invtry-ootd-9x16.png',
          { title: 'iNVTRY OOTD' }
        );

        assert.equal(result, tc.expected, tc.name);
        assert.equal(shareCalls, tc.expectShareCalls, `${tc.name}: share call count`);
        assert.equal(
          createObjectUrlCalls,
          tc.expectDownloadCalls,
          `${tc.name}: createObjectURL call count`
        );
        assert.equal(downloadClicks, tc.expectDownloadCalls, `${tc.name}: anchor click count`);
      }
    } finally {
      restoreDescriptor(globalThis, 'navigator', origNavigator);
      restoreDescriptor(globalThis, 'document', origDocument);
      restoreDescriptor(URL, 'createObjectURL', origCreateObjectUrl);
      restoreDescriptor(URL, 'revokeObjectURL', origRevokeObjectUrl);
      restoreDescriptor(globalThis, 'setTimeout', origSetTimeout);
    }
  });

  it('guards ResaleListingKitModal callers against showing saved feedback when cancelled', () => {
    const source = fs.readFileSync(
      path.join(ROOT, 'src/components/ResaleListingKitModal.tsx'),
      'utf8'
    );
    const resaleStart = source.indexOf('const handleExportResaleCard = async () =>');
    const ootdStart = source.indexOf('const handleExportOotdCard = async (preferShare: boolean) =>');
    const jsxStart = source.indexOf('if (!open) return null;');
    assert.ok(resaleStart >= 0 && ootdStart > resaleStart && jsxStart > ootdStart);

    const resaleBody = source.slice(resaleStart, ootdStart);
    const resaleShareIdx = resaleBody.indexOf('await shareOrDownloadCardBlob(');
    const resaleCancelIdx = resaleBody.indexOf("if (mode === 'cancelled') return;");
    assert.ok(resaleShareIdx >= 0 && resaleCancelIdx > resaleShareIdx);
    assert.ok(resaleCancelIdx < resaleBody.indexOf("triggerHaptic('medium')"));
    assert.ok(resaleCancelIdx < resaleBody.indexOf("trackProductEvent('resale_kit_exported'"));
    assert.ok(resaleCancelIdx < resaleBody.indexOf('showToast?.('));

    const ootdBody = source.slice(ootdStart, jsxStart);
    const preferStart = ootdBody.indexOf('if (preferShare) {');
    const elseStart = ootdBody.indexOf('} else {');
    assert.ok(preferStart >= 0 && elseStart > preferStart);
    const preferBody = ootdBody.slice(preferStart, elseStart);
    const ootdShareIdx = preferBody.indexOf('await shareOrDownloadCardBlob(');
    const ootdCancelIdx = preferBody.indexOf("if (mode === 'cancelled') return;");
    assert.ok(ootdShareIdx >= 0 && ootdCancelIdx > ootdShareIdx);
    assert.ok(ootdCancelIdx < preferBody.indexOf("trackProductEvent('ootd_card_shared'"));
    assert.ok(ootdCancelIdx < preferBody.indexOf('showToast?.('));
    assert.ok(ootdBody.indexOf("triggerHaptic('medium')") > elseStart);
  });
});

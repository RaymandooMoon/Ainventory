import { renderFittingExportPng } from '../../src/utils/imageExport.ts';
import { BRAND_LOGO_WAIT_MS } from '../../src/utils/brandLogoCanvas.ts';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  type OotdCardRatio,
  renderOotdShareCardPng,
  shareOrDownloadCardBlob,
} from '../../src/utils/ootdShareCard.ts';

interface ShareEnvLog {
  width: number;
  height: number;
  blobMime: string | null;
  fillTexts: string[];
  drawImageCalls: number;
  drawPositions: number[][];
  fills: number[][];
  loadedSrcs: string[];
  shareCalls: Array<{ title?: string; text?: string; files?: File[] }>;
  downloads: Array<{ href: string; download: string }>;
  revoked: Array<{ url: string; delayMs: number }>;
}

function withDescriptorSwap<T>(
  overrides: Record<string, unknown>,
  fn: () => Promise<T>
): Promise<T> {
  const saved = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries(overrides)) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    if (value === undefined) {
      delete (globalThis as Record<string, unknown>)[key];
    } else {
      Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
    }
  }
  return fn().finally(() => {
    for (const [key, desc] of saved.entries()) {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else delete (globalThis as Record<string, unknown>)[key];
    }
  });
}

async function runWithShareEnv(
  opts: {
    noDocument?: boolean;
    hasShare?: boolean;
    failSrc?: string;
    logoNeverComes?: boolean;
    textWidth?: number;
    canShare?: boolean;
    shareError?: Error;
  },
  fn: (log: ShareEnvLog) => Promise<void>
): Promise<ShareEnvLog> {
  const log: ShareEnvLog = {
    width: 0, height: 0, blobMime: null, fillTexts: [], drawImageCalls: 0,
    drawPositions: [], fills: [], loadedSrcs: [], shareCalls: [], downloads: [], revoked: [],
  };
  const noop = () => {};
  // Stub canvas records dimensions, requested MIME type, fillText strings, and drawImage counts (no pixel drawing).
  const ctx = {
    fillStyle: '', strokeStyle: '', lineWidth: 0, font: '', textAlign: 'left',
    createLinearGradient: () => ({ addColorStop: noop }),
    fillRect: (...args: number[]) => log.fills.push(args), beginPath: noop, roundRect: noop, arc: noop, stroke: noop, fill: noop,
    measureText: (text: string) => ({ width: text.length * (opts.textWidth ?? 14) }),
    fillText: (text: string) => { log.fillTexts.push(text); },
    drawImage: (_image: unknown, ...args: number[]) => {
      log.drawImageCalls += 1;
      log.drawPositions.push(args);
    },
  };
  const canvas = {
    set width(v: number) { log.width = v; },
    get width() { return log.width; },
    set height(v: number) { log.height = v; },
    get height() { return log.height; },
    getContext: () => ctx,
    toBlob: (cb: (b: Blob | null) => void, mime?: string) => {
      log.blobMime = mime ?? null;
      cb(new Blob(['png-bytes'], { type: mime ?? 'image/png' }));
    },
  };
  class FakeImage {
    crossOrigin = ''; width = 0; height = 0;
    naturalWidth = 1600;
    naturalHeight = 800;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(val: string) {
      log.loadedSrcs.push(val);
      if (opts.logoNeverComes && val.includes('/assets/brand/cloth-v2/')) return;
      queueMicrotask(() => {
        if (val.includes('fail') || (opts.failSrc && val.includes(opts.failSrc))) this.onerror?.();
        else { this.width = 100; this.height = 200; this.onload?.(); }
      });
    }
  }
  const fakeDoc = {
    body: { appendChild: noop, removeChild: noop },
    createElement: (tag: string) => {
      if (tag === 'canvas') return canvas;
      const anchor = { href: '', download: '', click() { log.downloads.push({ href: anchor.href, download: anchor.download }); } };
      return anchor;
    },
  };
  const fakeNav = opts.hasShare
    ? {
        ...(opts.canShare !== undefined ? { canShare: () => opts.canShare } : {}),
        share: async (data: { title?: string; text?: string; files?: File[] }) => {
          log.shareCalls.push(data);
          if (opts.shareError) throw opts.shareError;
        },
      }
    : {};
  const origCreate = URL.createObjectURL;
  const origRevoke = URL.revokeObjectURL;
  let pendingDelay = 0;
  URL.createObjectURL = () => 'blob:mock-ootd';
  URL.revokeObjectURL = (url: string) => { log.revoked.push({ url, delayMs: pendingDelay }); };
  try {
    await withDescriptorSwap(
      {
        document: opts.noDocument ? undefined : fakeDoc,
        Image: FakeImage,
        navigator: fakeNav,
        setTimeout: (cb: () => void, ms?: number) => {
          // The wait for the logo ends by itself only in the case of a logo that never comes.
          if (ms === BRAND_LOGO_WAIT_MS && !opts.logoNeverComes) return 2;
          pendingDelay = ms ?? 0;
          cb();
          return 1;
        },
      },
      () => fn(log)
    );
  } finally {
    URL.createObjectURL = origCreate;
    URL.revokeObjectURL = origRevoke;
  }
  return log;
}

describe('core OOTD share card options, Blob type, and share hand-over (stub canvas)', () => {
  it('preserves natural dimensions and draws the mark below the original fitting', async () => {
    const log = await runWithShareEnv({}, async () => {
      const blob = await renderFittingExportPng('sheet.webp');
      assert.equal(blob?.type, 'image/png');
      assert.equal(await renderFittingExportPng('fail.jpg'), null);
    });
    assert.equal(log.width, 1600);
    assert.ok(log.height > 800);
    assert.deepEqual(log.drawPositions, [[0, 0]]);
    assert.deepEqual(log.fills, [[0, 800, 1600, log.height - 800]]);
    assert.deepEqual(log.fillTexts, ['AI 생성']);
  });

  it('marks only a rendered fitting snapshot on both OOTD sizes, including the file share fallback', async () => {
    for (const ratio of ['4:5', '9:16'] as const) {
      for (const snapshotUrl of ['fitting', 'fail', undefined]) {
        const log = await runWithShareEnv({ hasShare: true, canShare: false }, async () => {
          const blob = await renderOotdShareCardPng({ ratio, snapshotUrl, garmentImages: ['garment'] });
          assert.ok(blob);
          assert.equal(await shareOrDownloadCardBlob(blob, 'look.png'), 'downloaded');
        });
        assert.equal(log.height, ratio === '4:5' ? 1350 : 1920);
        assert.equal(log.fillTexts.filter((text) => text === 'AI 생성').length, snapshotUrl === 'fitting' ? 1 : 0);
        assert.equal(log.downloads.length, 1);
      }
    }
  });

  it('27. sets 1080x1920/1080x1350 canvas size, requests image/png Blob, and passes weather/tag strings (not pixel drawing)', async () => {
    const cases: Array<{
      name: string; ratio?: OotdCardRatio; showWeather?: boolean; showTags?: boolean;
      weatherLabel?: string; garmentTags?: string[]; width: number; height: number;
      wantTexts: string[]; forbidTexts: string[];
    }> = [
      { name: 'default 9:16', weatherLabel: '맑음 18°', garmentTags: ['코트', '  ', '니트'], width: 1080, height: 1920, wantTexts: ['맑음 18°', '코트', '니트'], forbidTexts: [] },
      { name: 'explicit 4:5', ratio: '4:5', weatherLabel: '비 12°', garmentTags: ['셔츠'], width: 1080, height: 1350, wantTexts: ['비 12°', '셔츠'], forbidTexts: [] },
      { name: 'invalid ratio falls back to 9:16', ratio: '1:1' as OotdCardRatio, width: 1080, height: 1920, wantTexts: ['TODAY LOOK'], forbidTexts: [] },
      { name: 'hide weather', showWeather: false, weatherLabel: '숨길날씨', garmentTags: ['보일태그'], width: 1080, height: 1920, wantTexts: ['보일태그'], forbidTexts: ['숨길날씨'] },
      { name: 'hide tags', showTags: false, weatherLabel: '보일날씨', garmentTags: ['숨길태그'], width: 1080, height: 1920, wantTexts: ['보일날씨'], forbidTexts: ['숨길태그'] },
      { name: 'hide both', showWeather: false, showTags: false, weatherLabel: 'W', garmentTags: ['T'], width: 1080, height: 1920, wantTexts: ['TODAY LOOK'], forbidTexts: ['W', 'T'] },
      { name: 'caps weather 32, tag 24, count 5', weatherLabel: 'W'.repeat(40), garmentTags: ['t1', 't2', 't3', 't4', 'x'.repeat(30), 't6'], width: 1080, height: 1920, wantTexts: ['W'.repeat(32), 'x'.repeat(24)], forbidTexts: ['W'.repeat(33), 'x'.repeat(25), 't6'] },
    ];
    for (const tc of cases) {
      const log = await runWithShareEnv({}, async () => {
        const blob = await renderOotdShareCardPng(tc);
        assert.ok(blob instanceof Blob && blob.type === 'image/png', tc.name);
      });
      assert.equal(log.width, tc.width, tc.name);
      assert.equal(log.height, tc.height, tc.name);
      assert.equal(log.blobMime, 'image/png', tc.name);
      // The logo is a picture, drawn once; the name is not typed beside it.
      assert.equal(log.drawImageCalls, 1, tc.name);
      assert.equal(log.fillTexts.includes('iNVTRY'), false, tc.name);
      for (const t of tc.wantTexts) assert.ok(log.fillTexts.includes(t), `${tc.name} missing ${t}`);
      for (const t of tc.forbidTexts) assert.equal(log.fillTexts.includes(t), false, `${tc.name} drew ${t}`);
    }
    await runWithShareEnv({ noDocument: true }, async () => {
      assert.equal(await renderOotdShareCardPng({ ratio: '9:16' }), null);
    });
  });

  it('27. returns a Blob and counts image loads/drawImage hand-offs when pictures fail and caps collage at 4 (not pixel drawing)', async () => {
    const cases: Array<{ name: string; snapshotUrl?: string; garmentImages?: string[]; draws: number; loads: number }> = [
      { name: 'failed snapshot only', snapshotUrl: 'https://img/fail.png', draws: 0, loads: 1 },
      { name: 'failed snapshot falls back to collage', snapshotUrl: 'https://img/fail.png', garmentImages: ['https://img/ok1.png', 'https://img/fail2.png'], draws: 1, loads: 3 },
      { name: 'all collage images fail', garmentImages: ['https://img/fail1.png', 'https://img/fail2.png'], draws: 0, loads: 2 },
      { name: 'collage capped at 4', garmentImages: ['1', '2', '3', '4', '5', '6'], draws: 4, loads: 4 },
    ];
    for (const tc of cases) {
      const log = await runWithShareEnv({}, async () => {
        const blob = await renderOotdShareCardPng(tc);
        assert.ok(blob instanceof Blob, tc.name);
      });
      const logoLoads = log.loadedSrcs.filter((src) => src.includes('/assets/brand/cloth-v2/logo-dark-'));
      assert.equal(logoLoads.length, 1, tc.name);
      assert.equal(log.drawImageCalls, tc.draws + 1, tc.name);
      assert.equal(log.loadedSrcs.length, tc.loads + 1, tc.name);
    }
    for (const opts of [{ failSrc: '/assets/brand/cloth-v2/' }, { logoNeverComes: true }]) {
      const noLogo = await runWithShareEnv(opts, async () => {
        assert.ok((await renderOotdShareCardPng({ ratio: '4:5' })) instanceof Blob);
      });
      assert.equal(noLogo.drawImageCalls, 0);
      assert.ok(noLogo.fillTexts.includes('iNVTRY'), 'the name is written when the logo picture is missing or late');
    }
  });

  it('27. cuts a long title before it reaches the logo', async () => {
    const title = '가'.repeat(60);
    const log = await runWithShareEnv({ textWidth: 26 }, async () => {
      assert.ok(await renderOotdShareCardPng({ title }));
    });
    const drawn = log.fillTexts.find((text) => text.startsWith('가가')) || '';
    assert.ok(drawn.endsWith('…'), drawn);
    assert.ok(76 + drawn.length * 26 < 746, `${drawn.length}`);
  });

  it('27. shares via navigator.share when supported and downloads only when sharing is unavailable', async () => {
    const blob = new Blob(['png'], { type: 'image/png' });
    const shared = await runWithShareEnv({ hasShare: true, canShare: true }, async () => {
      assert.equal(await shareOrDownloadCardBlob(blob, 'ootd.png', { title: 'Look' }), 'shared');
    });
    assert.equal(shared.shareCalls.length, 1);
    assert.equal(shared.shareCalls[0].files?.[0]?.name, 'ootd.png');
    assert.equal(shared.downloads.length, 0);

    for (const [name, opts] of [
      ['no share API', { hasShare: false }],
      ['canShare false', { hasShare: true, canShare: false }],
    ] as Array<[string, { hasShare: boolean; canShare?: boolean }]>) {
      const dl = await runWithShareEnv(opts, async () => {
        assert.equal(await shareOrDownloadCardBlob(blob, 'ootd.png'), 'downloaded', name);
      });
      assert.equal(dl.shareCalls.length, 0, name);
      assert.deepEqual(dl.downloads, [{ href: 'blob:mock-ootd', download: 'ootd.png' }], name);
      assert.deepEqual(dl.revoked, [{ url: 'blob:mock-ootd', delayMs: 5000 }], name);
    }
  });

  it.todo('27. closing the share sheet (AbortError) does not download the file (see CHANGES3.md Looks wrong)');
});

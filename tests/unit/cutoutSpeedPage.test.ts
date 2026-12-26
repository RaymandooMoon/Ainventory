import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  backendFromEvidence,
  backendLabel,
  comparisonLine,
  createEmptyRunState,
  diffPixels,
  formatResultLine,
  formatResultLineForState,
  isFallbackAdapter,
  median,
  pickOrder,
  ratioText,
  reasonText,
  type CutoutRunState,
  type WaySummaryOk,
} from '../../site/cutout-speed/cutoutSpeedStats.ts';

const repoRoot = path.resolve(import.meta.dirname, '..', '..');

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(repoRoot, relPath), 'utf8');
}

describe('cutoutSpeedStats pure helpers', () => {
  it('computes medians accurately for odd, even, unsorted, and empty arrays', () => {
    assert.equal(median([30, 10, 20]), 20);
    assert.equal(median([40, 10, 30, 20]), 25);
    assert.equal(median([42]), 42);
    assert.ok(Number.isNaN(median([])));
    assert.ok(Number.isNaN(median([Number.NaN, Number.POSITIVE_INFINITY])));
  });

  it('formats comparison ratio text and treats differences within 10% as equal', () => {
    assert.equal(ratioText(1000, 950), '차이가 10% 안쪽이에요');
    assert.equal(ratioText(1000, 1000), '차이가 10% 안쪽이에요');
    assert.equal(ratioText(1000, 1100), '차이가 10% 안쪽이에요');
    assert.equal(ratioText(2500, 1000), 'WebGPU가 2.5배 빨라요');
    assert.equal(ratioText(500, 1000), 'CPU가 2배 빨라요');
    assert.equal(ratioText(0, 1000), '비교할 수 없어요.');
  });

  it('alternates execution order starting with CPU first', () => {
    assert.deepEqual(pickOrder(0), ['cpu', 'gpu']);
    assert.deepEqual(pickOrder(1), ['gpu', 'cpu']);
    assert.deepEqual(pickOrder(2), ['cpu', 'gpu']);
    assert.deepEqual(pickOrder(3), ['gpu', 'cpu']);
  });

  it('infers actual backend from GPUQueue submit evidence and fallback flag', () => {
    const seen = { gpuExists: true, countable: true, fallback: false, adapterNamed: true };
    assert.equal(backendFromEvidence({ ...seen, runSubmits: [4, 4, 4] }), 'webgpu');
    assert.equal(backendFromEvidence({ ...seen, runSubmits: [4, 4, 4], fallback: true }), 'webgpu-software');
    assert.equal(backendFromEvidence({ ...seen, runSubmits: [4, 4, 4], adapterNamed: false }), 'webgpu-unnamed');
    // The first run may have used the GPU: only the measured ones count, and all of them.
    assert.equal(backendFromEvidence({ ...seen, runSubmits: [4, 0, 0] }), 'mixed');
    assert.equal(backendFromEvidence({ ...seen, runSubmits: [0, 0, 0] }), 'wasm');
    assert.equal(backendFromEvidence({ ...seen, runSubmits: [0, 0, 0], countable: false }), 'unknown');
    assert.equal(backendFromEvidence({ ...seen, runSubmits: [0, 0, 0], countable: false, gpuExists: false }), 'wasm');
    assert.equal(backendLabel('webgpu'), 'WebGPU');
    assert.equal(backendLabel('webgpu-software'), 'WebGPU(소프트웨어)');
    assert.equal(backendLabel('wasm'), 'CPU(WASM)');

    assert.equal(isFallbackAdapter({ isFallbackAdapter: true }), true);
    assert.equal(isFallbackAdapter({ infoIsFallbackAdapter: true }), true);
    assert.equal(isFallbackAdapter({ description: 'SwiftShader Device' }), true);
    assert.equal(isFallbackAdapter({ vendor: 'mesa', architecture: 'llvmpipe' }), true);
    assert.equal(isFallbackAdapter({ description: 'Software Rasterizer' }), true);
    assert.equal(isFallbackAdapter({ description: 'Microsoft Basic Render Driver' }), true);
    assert.equal(isFallbackAdapter({ vendor: 'apple', architecture: 'metal-3' }), false);
  });

  it('shows ratio only when CPU ran on wasm and GPU ran on real WebGPU', () => {
    const adapter = {
      available: true,
      shaderF16: true,
      fallback: false,
      named: true,
      vendor: 'apple',
      architecture: 'metal-3',
    };
    const makeOk = (
      way: 'cpu' | 'gpu',
      backend: 'webgpu' | 'webgpu-software' | 'wasm',
      runsMs: [number, number, number],
      gpuSubmits: number
    ): WaySummaryOk => ({
      ok: true,
      way,
      prepMs: 3000,
      bytes: 90 * 1024 * 1024,
      firstMs: 2500,
      runsMs,
      backend,
      gpuSubmits,
      adapter,
    });

    assert.equal(
      comparisonLine(
        makeOk('cpu', 'wasm', [2000, 2000, 2000], 0),
        makeOk('gpu', 'webgpu', [800, 800, 800], 10)
      ),
      'WebGPU가 2.5배 빨라요'
    );
    assert.equal(
      comparisonLine(
        makeOk('cpu', 'wasm', [2000, 2000, 2000], 0),
        makeOk('gpu', 'wasm', [1900, 1900, 1900], 0)
      ),
      'WebGPU로 처리됐는지 확인되지 않아 속도를 비교하지 않아요.'
    );
    assert.equal(
      comparisonLine(
        makeOk('cpu', 'wasm', [2000, 2000, 2000], 0),
        makeOk('gpu', 'webgpu-software', [5000, 5000, 5000], 8)
      ),
      'WebGPU로 처리됐는지 확인되지 않아 속도를 비교하지 않아요.'
    );
    assert.equal(
      comparisonLine(
        makeOk('cpu', 'webgpu', [2000, 2000, 2000], 3),
        makeOk('gpu', 'webgpu', [800, 800, 800], 10)
      ),
      'WebGPU로 처리됐는지 확인되지 않아 속도를 비교하지 않아요.'
    );
    assert.equal(comparisonLine(makeOk('cpu', 'wasm', [2000, 2000, 2000], 0), undefined), null);
  });

  it('computes premultiplied RGBA pixel differences over threshold 24', () => {
    // Transparent pixels with different RGB should match once alpha is multiplied in.
    const a = new Uint8ClampedArray([
      255, 0, 0, 0,
      100, 100, 100, 255,
      100, 100, 100, 255,
      0, 0, 0, 255,
    ]);
    const b = new Uint8ClampedArray([
      0, 255, 0, 0,
      124, 100, 100, 255, // diff = 24 (not over threshold)
      125, 100, 100, 255, // diff = 25 (over threshold)
      0, 0, 0, 0, // alpha diff = 255 (over threshold)
    ]);

    const res = diffPixels(a, b, 24);
    assert.equal(res.total, 4);
    assert.equal(res.diffCount, 2);
    assert.equal(res.percent, 50);
    assert.deepEqual(Array.from(res.mask.slice(0, 4)), [0, 0, 0, 0]);
    assert.deepEqual(Array.from(res.mask.slice(4, 8)), [0, 0, 0, 0]);
    assert.deepEqual(Array.from(res.mask.slice(8, 12)), [255, 0, 0, 255]);
    assert.deepEqual(Array.from(res.mask.slice(12, 16)), [255, 0, 0, 255]);

    assert.throws(() => diffPixels(new Uint8ClampedArray(4), new Uint8ClampedArray(8), 24));
  });

  it('returns plain Korean messages for every failure reason', () => {
    assert.equal(reasonText('no-webgpu'), '이 브라우저는 WebGPU를 지원하지 않아요.');
    assert.equal(
      reasonText('oom'),
      '메모리가 모자라 멈췄어요. 다른 앱과 탭을 닫고 다시 해 주세요.'
    );
    assert.equal(reasonText('load-error'), '파일을 받지 못했어요. 인터넷을 확인해 주세요.');
    assert.equal(reasonText('gpu-lost'), 'GPU 작업이 중간에 끊겼어요.');
    assert.equal(reasonText('timeout'), '3분 동안 진행이 없어 멈췄어요.');
    assert.equal(reasonText('unknown'), '처리 중에 문제가 생겼어요. 다시 시도해 주세요.');
  });

  it('formats a single-line summary without newlines', () => {
    const line = formatResultLine({
      timestamp: '2026-12-26 22:00',
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 Version/18.2 Mobile/15E148 Safari/604.1',
      cores: 6,
      crossOriginIsolated: false,
      adapter: {
        available: true,
        shaderF16: true,
        fallback: false,
        named: true,
        vendor: 'apple',
        architecture: 'metal-3',
      },
      photoLabel: '내 사진',
      photoWidth: 1200,
      photoHeight: 1600,
      order: ['gpu', 'cpu'],
      results: {
        cpu: {
          ok: true,
          way: 'cpu',
          prepMs: 4200,
          bytes: 94 * 1024 * 1024,
          firstMs: 3100,
          runsMs: [2200, 2100, 2300],
          backend: 'wasm',
          gpuSubmits: 0,
          adapter: {
            available: true,
            shaderF16: true,
            fallback: false,
            named: true,
            vendor: 'apple',
            architecture: 'metal-3',
          },
        },
        gpu: {
          ok: false,
          way: 'gpu',
          stage: 'first',
          reason: 'gpu-lost',
        },
      },
      diffPercent: null,
    });

    assert.equal(/[\r\n]/.test(line), false);
    assert.match(line, /2026-12-26 22:00/);
    assert.match(line, /Safari 18\.2 \/ iOS 18\.2/);
    assert.match(line, /cores=6/);
    assert.match(line, /coi=no/);
    assert.match(line, /vendor=apple/);
    assert.match(line, /f16=yes/);
    assert.match(line, /photo=내 사진 1200x1600/);
    assert.match(line, /order=gpu>cpu/);
    assert.match(line, /cpu:first=3100ms,med=2200ms,backend=wasm,mb=94\.0,prep=4\.2s/);
    assert.match(line, /gpu:fail\(gpu-lost@first\)/);
    assert.match(line, /diff=na/);
  });

  it('uses the photo stored in the run state even after another photo is selected', () => {
    const adapter = {
      available: true,
      shaderF16: true,
      fallback: false,
      named: true,
      vendor: 'apple',
      architecture: 'metal-3',
    };
    const runState: CutoutRunState = {
      photo: { label: '베이지 트렌치', width: 1200, height: 1600 },
      order: ['cpu', 'gpu'],
      results: {
        cpu: {
          ok: true,
          way: 'cpu',
          prepMs: 4000,
          bytes: 90 * 1024 * 1024,
          firstMs: 3000,
          runsMs: [2000, 2100, 2200],
          backend: 'wasm',
          gpuSubmits: 0,
          adapter,
        },
        gpu: {
          ok: true,
          way: 'gpu',
          prepMs: 4500,
          bytes: 90 * 1024 * 1024,
          firstMs: 1200,
          runsMs: [800, 820, 810],
          backend: 'webgpu',
          gpuSubmits: 18,
          adapter,
        },
      },
      diffPercent: 1.25,
    };

    const line = formatResultLineForState(runState, {
      timestamp: '2026-12-26 23:00',
      userAgent:
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36',
      cores: 8,
      crossOriginIsolated: false,
      adapter,
    });

    assert.match(line, /photo=베이지 트렌치 1200x1600/);
    assert.match(line, /gpu:first=1200ms,med=810ms,backend=webgpu,submits=18,mb=90\.0,prep=4\.5s/);
    assert.match(line, /diff=1\.25%/);

    const cleared = createEmptyRunState();
    assert.equal(cleared.photo, null);
    assert.deepEqual(cleared.results, {});
    assert.equal(cleared.diffPercent, null);
  });
});

describe('cutout-speed static privacy and build configuration', () => {
  it('removes file-name backend guessing from cutout-speed source files', () => {
    const marker = `.${'jsep'}`;
    for (const file of [
      'site/cutout-speed/cutoutSpeedStats.ts',
      'site/cutout-speed/runner.ts',
      'site/cutout-speed/main.ts',
      'site/cutout-speed/index.html',
      'site/cutout-speed/runner.html',
    ]) {
      const content = readRepoFile(file).toLowerCase();
      assert.equal(content.includes(marker), false, `${file} must not contain ${marker}`);
      assert.equal(
        content.includes('backendfromkeys'),
        false,
        `${file} must not reference backendFromKeys`
      );
    }
  });
  it('marks both html files with noindex, nofollow, noarchive', () => {
    for (const file of ['site/cutout-speed/index.html', 'site/cutout-speed/runner.html']) {
      const html = readRepoFile(file);
      assert.match(
        html,
        /<meta[^>]*name=["']robots["'][^>]*content=["'][^"']*noindex[^"']*nofollow[^"']*noarchive[^"']*["']/i,
        `${file} must carry noindex, nofollow, noarchive meta robots`
      );
    }
  });

  it('sets X-Robots-Tag and Cache-Control no-cache for /cutout-speed and /cutout-speed/*', () => {
    const headers = readRepoFile('site/public/_headers');
    for (const route of ['/cutout-speed', '/cutout-speed/*']) {
      const escaped = route.replace(/\*/g, '\\*').replace(/\//g, '\\/');
      const blockMatch = headers.match(new RegExp(`^${escaped}\\r?\\n((?:  .+\\r?\\n?)+)`, 'm'));
      assert.ok(blockMatch, `missing _headers block for ${route}`);
      const block = blockMatch[1];
      assert.match(block, /X-Robots-Tag:\s*[^\r\n]*noindex[^\r\n]*nofollow[^\r\n]*noarchive/i);
      assert.match(block, /Cache-Control:\s*[^\r\n]*no-cache/i);
    }
  });

  it('keeps cutout-speed out of sitemap.xml, robots.txt, and site/index.html', () => {
    for (const file of ['site/public/sitemap.xml', 'site/public/robots.txt', 'site/index.html']) {
      assert.equal(
        readRepoFile(file).includes('cutout-speed'),
        false,
        `${file} must not mention cutout-speed`
      );
    }
  });

  it('registers both html files and dev route in vite.site.config.ts', () => {
    const viteConfig = readRepoFile('vite.site.config.ts');
    assert.match(viteConfig, /cutout-speed\/index\.html/);
    assert.match(viteConfig, /cutout-speed\/runner\.html/);
    assert.match(viteConfig, /pathname === '\/cutout-speed'/);
  });
});

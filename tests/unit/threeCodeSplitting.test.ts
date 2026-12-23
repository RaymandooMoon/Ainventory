import assert from 'node:assert/strict';
import fs from 'node:fs';
import { runInNewContext } from 'node:vm';
import path from 'node:path';
import { beforeEach, describe, it } from 'node:test';
import {
  detectSoftwareWebGlFromContext,
  isLowEndDevice,
  peekCachedSoftwareWebGl,
  resetSoftwareWebGlCacheForTests,
} from '../../src/utils/webglCapabilities.ts';
import { isChunkImportFailure } from '../../src/utils/lazyWithChunkRetry.ts';

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

describe('Three.js Code-Splitting & Zero-Three WebGL Capability Contracts', () => {
  beforeEach(() => {
    resetSoftwareWebGlCacheForTests();
  });

  it('classifies hardware vs software WebGL renderers without importing three and caches the result', () => {
    assert.equal(peekCachedSoftwareWebGl(), null);

    const mockSwGl = {
      RENDERER: 0x1f01,
      getExtension: (name: string) =>
        name === 'WEBGL_debug_renderer_info' ? { UNMASKED_RENDERER_WEBGL: 0x9246 } : null,
      getParameter: (param: number) => (param === 0x9246 ? 'Google SwiftShader' : 'WebGL'),
    } as unknown as WebGLRenderingContext;

    assert.equal(detectSoftwareWebGlFromContext(mockSwGl), true);
    assert.equal(peekCachedSoftwareWebGl(), true);

    resetSoftwareWebGlCacheForTests();
    const mockHwGl = {
      RENDERER: 0x1f01,
      getExtension: () => ({ UNMASKED_RENDERER_WEBGL: 0x9246 }),
      getParameter: () => 'Apple GPU',
    } as unknown as WebGLRenderingContext;

    assert.equal(detectSoftwareWebGlFromContext(mockHwGl), false);
    assert.equal(peekCachedSoftwareWebGl(), false);
  });

  it('detects dynamic chunk load failures accurately for retry handling', () => {
    assert.equal(isChunkImportFailure(new Error('Failed to fetch dynamically imported module')), true);
    assert.equal(isChunkImportFailure(new Error('Importing a module script failed.')), true);
    assert.equal(isChunkImportFailure(Object.assign(new Error('boom'), { name: 'ChunkLoadError' })), true);
    assert.equal(isChunkImportFailure(new TypeError('Cannot read properties of undefined')), false);
    assert.equal(isChunkImportFailure(null), false);
  });

  it('keeps WeatherGlassScissorOverlay, OutfitStudioView, LazyStoreModalHost, and GachaPortalFallback2D free of static three imports', () => {
    const webglCapSrc = readRepoFile('src/utils/webglCapabilities.ts');
    assert.doesNotMatch(webglCapSrc, /from\s+['"]three(?:\/|['"])/);

    const scissorSrc = readRepoFile('src/components/weather/WeatherGlassScissorOverlay.tsx');
    assert.doesNotMatch(scissorSrc, /threeRuntimeCapabilities/);
    assert.doesNotMatch(scissorSrc, /from\s+['"]three(?:\/|['"])/);
    assert.match(scissorSrc, /webglCapabilities\.ts/);

    const studioSrc = readRepoFile('src/components/OutfitStudioView.jsx');
    assert.doesNotMatch(studioSrc, /import\s+StoreModal\s+from\s+['"]\.\/StoreModal\.jsx['"]/);
    assert.match(studioSrc, /LazyStoreModalHost/);

    const hostSrc = readRepoFile('src/components/gacha/LazyStoreModalHost.tsx');
    assert.doesNotMatch(hostSrc, /from\s+['"]three(?:\/|['"])/);
    assert.match(hostSrc, /createLazyStoreModal/);

    const loaderSrc = readRepoFile('src/components/gacha/storeModalLoader.ts');
    assert.doesNotMatch(loaderSrc, /from\s+['"]three(?:\/|['"])/);
    assert.match(loaderSrc, /import\(['"]\.\.\/StoreModal\.jsx['"]\)/);

    const fallbackSrc = readRepoFile('src/components/gacha/GachaPortalFallback2D.tsx');
    assert.doesNotMatch(fallbackSrc, /from\s+['"]three(?:\/|['"])/);

    const storeSrc = readRepoFile('src/components/StoreModal.jsx');
    assert.doesNotMatch(storeSrc, /import\s+GachaFullScreenPortal\s+from/);
    assert.doesNotMatch(storeSrc, /import\s+StoreThreeGachaStage\s+from/);
    assert.match(storeSrc, /unlockGachaAudio/);
  });

  it('unifies RoomEnvironment imports on three/addons/environments/RoomEnvironment.js', () => {
    const materialsSrc = readRepoFile('src/three/stages/stageMaterials.ts');
    assert.doesNotMatch(materialsSrc, /three\/examples\/jsm\/environments\/RoomEnvironment\.js/);
    assert.match(materialsSrc, /three\/addons\/environments\/RoomEnvironment\.js/);
  });
});

it('uses the low-end path when either device hint is at most two', () => {
  assert.equal(isLowEndDevice({ hardwareConcurrency: 2, deviceMemory: 8 }), true);
  assert.equal(isLowEndDevice({ hardwareConcurrency: 8, deviceMemory: 2 }), true);
  assert.equal(isLowEndDevice({ hardwareConcurrency: 4 }), false);
  assert.equal(isLowEndDevice({}), false);
});

it('starts the site hero 3D on idle after first paint, but keeps the poster for reduced motion until interaction', () => {
  const src = readRepoFile('src/site/AinvtrySiteApp.tsx');
  const effect = src.slice(src.indexOf('if (heroThreeReady) return'), src.indexOf('}, [heroThreeReady'));
  for (const mode of ['idle', 'early', 'embed', 'reduced', 'lowEnd']) {
    const events = new EventTarget();
    const frames: Array<() => void> = [];
    const idles: Array<() => void> = [];
    Object.assign(events, {
      requestIdleCallback: (fn: () => void) => { idles.push(fn); return idles.length; },
      cancelIdleCallback() {},
      matchMedia: () => ({ matches: mode === 'reduced' }),
    });
    let ready = false;
    const cleanup = runInNewContext(`(() => { ${effect} })()`, {
      window: events,
      heroThreeReady: false,
      lowEnd: mode === 'lowEnd',
      isIrCoverEmbed: mode === 'embed',
      setHeroThreeReady: () => { ready = true; },
      requestAnimationFrame: (fn: () => void) => frames.push(fn),
      cancelAnimationFrame() {},
    });
    if (mode === 'early') events.dispatchEvent(new Event('pointerdown'));
    frames.shift()!();
    assert.equal(ready, false);
    frames.shift()!();
    assert.equal(ready, mode === 'early' || mode === 'embed');
    if (mode === 'idle') {
      assert.equal(idles.length, 1);
      idles.shift()!();
      assert.equal(ready, true);
    }
    if (mode === 'reduced' || mode === 'lowEnd') {
      assert.equal(idles.length, 0);
      assert.equal(ready, false);
    }
    events.dispatchEvent(new Event('keydown'));
    assert.equal(ready, true);
    cleanup();
  }
});

it('starts snow once after paint, load or its deadline, and idle without interaction', () => {
  const src = readRepoFile('src/site/AinvtrySiteApp.tsx');
  const effect = src.slice(src.indexOf('if (isIrCoverEmbed || snowReady)'), src.indexOf('}, [isIrCoverEmbed, snowReady]'));
  for (const mode of ['complete', 'load', 'timeout', 'embed']) {
    const events = new EventTarget();
    const frames: Array<() => void> = [];
    const idles: Array<() => void> = [];
    let deadline = () => {};
    let ready = false;
    Object.assign(events, {
      setTimeout(fn: () => void, ms: number) { assert.equal(ms, 1200); deadline = fn; },
      clearTimeout() {},
    });
    const cleanup = runInNewContext(`(() => { ${effect} })()`, {
      window: events, document: { readyState: mode }, snowReady: false, isIrCoverEmbed: mode === 'embed',
      requestAnimationFrame: (fn: () => void) => frames.push(fn),
      cancelAnimationFrame() {},
      scheduleIdleTask(fn: () => void, ms: number) {
        assert.equal(ms, 400);
        idles.push(fn);
        return () => {};
      },
      startLog: { mark(name: string) { assert.equal(name, 'snow ready'); } },
      setSnowReady: () => { ready = true; },
    });
    if (mode === 'embed') {
      assert.equal(frames.length, 0);
      continue;
    }
    frames.shift()!();
    assert.equal(idles.length, 0);
    frames.shift()!();
    assert.equal(idles.length, mode === 'complete' ? 1 : 0);
    if (mode === 'timeout') deadline();
    events.dispatchEvent(new Event('load'));
    assert.equal(idles.length, 1);
    assert.equal(ready, false);
    idles.shift()!();
    assert.equal(ready, true);
    cleanup();
  }
});

it('schedules the timed minigame prefetch only after hero interaction', () => {
  const src = readRepoFile('src/site/AinvtrySiteApp.tsx');
  const timer = src.indexOf('}, 15_000)');
  const effect = src.slice(src.lastIndexOf('useEffect(', timer), src.indexOf(']);', timer) + 3);
  for (const heroThreeReady of [false, true]) {
    let scheduled = false;
    runInNewContext(effect, {
      useEffect: (run: () => void) => run(),
      heroThreeReady, connectionHealth: 'online', minigamePrefetched: false, isIrCoverEmbed: false,
      scheduleAfterFirstPaint: () => { scheduled = true; },
    });
    assert.equal(scheduled, heroThreeReady);
  }
});

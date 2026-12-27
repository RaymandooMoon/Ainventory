import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import {
  STAGE_STILL_SESSION_KEY,
  detectSoftwareWebGl,
  detectSoftwareWebGlFromContext,
  isStageStillImmediate,
  peekCachedSoftwareWebGl,
  readStoredStageStill,
  readStoredStageStillState,
  resetStageStillStateForTests,
  shouldMountCharacterRelightCanvas,
  startStageSlowProbe,
  writeStoredStageStill,
} from '../../src/utils/webglCapabilities.ts';
import {
  computeStageParallaxOffset,
  mountStageParallaxRig,
  shouldRunStageParallaxRig,
} from '../../src/hooks/useStageParallaxRig.ts';

function createMockGl(rendererName: string): WebGLRenderingContext {
  const ext = { UNMASKED_RENDERER_WEBGL: 0x9246 };
  return {
    RENDERER: 0x1f01,
    getExtension: (name: string) => {
      if (name === 'WEBGL_debug_renderer_info') return ext;
      if (name === 'WEBGL_lose_context') return { loseContext: () => undefined };
      return null;
    },
    getParameter: (param: number) => (param === 0x9246 || param === 0x1f01 ? rendererName : ''),
  } as unknown as WebGLRenderingContext;
}

function createMemoryStorage(): {
  store: Map<string, string>;
  storage: Pick<Storage, 'getItem' | 'setItem'>;
} {
  const store = new Map<string, string>();
  return {
    store,
    storage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
    },
  };
}

function createFrameDriver() {
  let nextId = 1;
  const pending = new Map<number, (nowMs: number) => void>();
  const canceled: number[] = [];
  return {
    requestFrame: (cb: (nowMs: number) => void) => {
      const id = nextId++;
      pending.set(id, cb);
      return id;
    },
    cancelFrame: (id: number) => {
      canceled.push(id);
      pending.delete(id);
    },
    step: (nowMs: number) => {
      const first = pending.entries().next();
      if (first.done) return false;
      const [id, cb] = first.value;
      pending.delete(id);
      cb(nowMs);
      return true;
    },
    pendingCount: () => pending.size,
    canceled,
  };
}

function withGlobalOverride<K extends 'window' | 'document' | 'navigator'>(
  key: K,
  value: unknown,
  fn: () => void
): void {
  const prev = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, {
    value,
    configurable: true,
    writable: true,
  });
  try {
    fn();
  } finally {
    if (prev) {
      Object.defineProperty(globalThis, key, prev);
    } else {
      Reflect.deleteProperty(globalThis, key);
    }
  }
}

afterEach(() => {
  resetStageStillStateForTests();
});

describe('stage still detection and session persistence', () => {
  it('classifies software renderer names and caches a single WebGL probe per page', () => {
    for (const swName of [
      'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)))',
      'llvmpipe (LLVM 15.0.7, 256 bits)',
      'softpipe',
      'Microsoft Basic Render Driver',
    ]) {
      resetStageStillStateForTests();
      assert.equal(detectSoftwareWebGlFromContext(createMockGl(swName)), true);
      assert.equal(peekCachedSoftwareWebGl(), true);
    }

    resetStageStillStateForTests();
    let createCanvasCount = 0;
    let loseContextCount = 0;
    const hwGl = {
      RENDERER: 0x1f01,
      getExtension: (name: string) => {
        if (name === 'WEBGL_debug_renderer_info') return { UNMASKED_RENDERER_WEBGL: 0x9246 };
        if (name === 'WEBGL_lose_context') {
          return {
            loseContext: () => {
              loseContextCount += 1;
            },
          };
        }
        return null;
      },
      getParameter: () => 'Apple M3 Pro',
    };
    const mockDocument = {
      createElement: () => {
        createCanvasCount += 1;
        return {
          width: 300,
          height: 150,
          getContext: (kind: string) => (kind === 'webgl2' ? hwGl : null),
        };
      },
    };

    withGlobalOverride('document', mockDocument, () => {
      assert.equal(detectSoftwareWebGl(), false);
      assert.equal(detectSoftwareWebGl(), false);
      assert.equal(detectSoftwareWebGlFromContext(createMockGl('SwiftShader')), false);
    });
    assert.equal(createCanvasCount, 1);
    assert.equal(loseContextCount, 1);
  });

  it('never marks a stage still by low core count or memory alone', () => {
    detectSoftwareWebGlFromContext(createMockGl('NVIDIA GeForce RTX 4080'));
    const { storage } = createMemoryStorage();
    withGlobalOverride('window', { sessionStorage: storage }, () => {
      withGlobalOverride('navigator', { hardwareConcurrency: 1, deviceMemory: 1 }, () => {
        assert.equal(isStageStillImmediate(), false);
      });
    });
  });

  it('reads and writes sessionStorage safely and short-circuits probing when already stored still', () => {
    const { store, storage } = createMemoryStorage();
    assert.equal(readStoredStageStillState(storage), null);
    assert.equal(readStoredStageStill(storage), false);

    writeStoredStageStill(true, storage);
    assert.equal(store.get(STAGE_STILL_SESSION_KEY), '1');
    assert.equal(readStoredStageStillState(storage), true);
    assert.equal(readStoredStageStill(storage), true);

    writeStoredStageStill(false, storage);
    assert.equal(store.get(STAGE_STILL_SESSION_KEY), '0');
    assert.equal(readStoredStageStillState(storage), false);
    assert.equal(readStoredStageStill(storage), false);

    const throwingStorage: Pick<Storage, 'getItem' | 'setItem'> = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    assert.equal(readStoredStageStillState(throwingStorage), null);
    assert.equal(readStoredStageStill(throwingStorage), false);
    assert.doesNotThrow(() => writeStoredStageStill(true, throwingStorage));

    writeStoredStageStill(true, storage);
    let probeCalls = 0;
    withGlobalOverride('window', { sessionStorage: storage }, () => {
      withGlobalOverride(
        'document',
        {
          createElement: () => {
            probeCalls += 1;
            return { getContext: () => null };
          },
        },
        () => {
          assert.equal(isStageStillImmediate(), true);
        }
      );
    });
    assert.equal(probeCalls, 0);
  });

  it('marks still and stores session state after 3 consecutive visible seconds below 12 FPS', () => {
    const driver = createFrameDriver();
    const { store, storage } = createMemoryStorage();
    const results: boolean[] = [];

    startStageSlowProbe({
      requestFrame: driver.requestFrame,
      cancelFrame: driver.cancelFrame,
      isPageVisible: () => true,
      subscribeVisibility: () => () => undefined,
      storage,
      onMeasured: (isSlow) => results.push(isSlow),
    });

    // Anchor frame + 30 frames spaced 100ms apart (10 FPS for 3000ms)
    for (let i = 0; i <= 30; i += 1) {
      driver.step(i * 100);
    }

    assert.deepEqual(results, [true]);
    assert.equal(store.get(STAGE_STILL_SESSION_KEY), '1');
    assert.equal(driver.pendingCount(), 0);
  });

  it('keeps stage animated and stores session state when measured at or above 12 FPS', () => {
    const driver = createFrameDriver();
    const { store, storage } = createMemoryStorage();
    const results: boolean[] = [];

    startStageSlowProbe({
      requestFrame: driver.requestFrame,
      cancelFrame: driver.cancelFrame,
      isPageVisible: () => true,
      subscribeVisibility: () => () => undefined,
      storage,
      onMeasured: (isSlow) => results.push(isSlow),
    });

    // Exact 12 FPS: 12 frames over 1000ms (integer spacing avoids float drift)
    const timestamps = [0, 83, 166, 250, 333, 416, 500, 583, 666, 750, 833, 916, 1000];
    for (const ts of timestamps) {
      driver.step(ts);
    }

    assert.deepEqual(results, [false]);
    assert.equal(store.get(STAGE_STILL_SESSION_KEY), '0');
    assert.equal(driver.pendingCount(), 0);
  });

  it('resets the slow timer on hidden visibility and does not trigger on a brief dip', () => {
    const driver = createFrameDriver();
    const { store, storage } = createMemoryStorage();
    const results: boolean[] = [];
    let visible = true;
    let onVisibility: () => void = () => undefined;

    const cancel = startStageSlowProbe({
      requestFrame: driver.requestFrame,
      cancelFrame: driver.cancelFrame,
      isPageVisible: () => visible,
      subscribeVisibility: (cb) => {
        onVisibility = cb;
        return () => undefined;
      },
      storage,
      onMeasured: (isSlow) => results.push(isSlow),
    });

    // 2 seconds at 10 FPS while visible (not yet 3s)
    for (let i = 0; i <= 20; i += 1) {
      driver.step(i * 100);
    }
    assert.deepEqual(results, []);

    // Page becomes hidden, accumulator resets
    visible = false;
    onVisibility();
    driver.step(5000);
    assert.deepEqual(results, []);

    // Page becomes visible again: 2 more slow seconds then 1 fast second -> not still
    visible = true;
    for (let i = 0; i <= 20; i += 1) {
      driver.step(5100 + i * 100);
    }
    assert.deepEqual(results, []);
    for (let i = 1; i <= 20; i += 1) {
      driver.step(7100 + i * 50);
    }

    assert.deepEqual(results, [false]);
    assert.equal(store.get(STAGE_STILL_SESSION_KEY), '0');
    cancel();
  });

  it('stops requesting frames when canceled before measurement finishes', () => {
    const driver = createFrameDriver();
    const { store, storage } = createMemoryStorage();
    const results: boolean[] = [];

    const cancel = startStageSlowProbe({
      requestFrame: driver.requestFrame,
      cancelFrame: driver.cancelFrame,
      isPageVisible: () => true,
      subscribeVisibility: () => () => undefined,
      storage,
      onMeasured: (isSlow) => results.push(isSlow),
    });

    assert.equal(driver.pendingCount(), 1);
    cancel();
    assert.equal(driver.pendingCount(), 0);
    assert.equal(driver.canceled.length, 1);
    assert.deepEqual(results, []);
    assert.equal(store.size, 0);
  });
});

describe('parallax rig and relight canvas gating under still stage', () => {
  it('does not start a parallax loop or attach listeners when still, and preserves idle sway otherwise', () => {
    assert.equal(shouldRunStageParallaxRig({ enabled: true, paused: false, still: true }), false);
    assert.equal(shouldRunStageParallaxRig({ enabled: true, paused: false, still: false }), true);

    const styleProps = new Map<string, string>();
    const hostEl = {
      style: {
        setProperty: (k: string, v: string) => {
          styleProps.set(k, v);
        },
      },
    } as unknown as HTMLElement;

    let rafCalls = 0;
    let cancelCalls = 0;
    let listenerAdds = 0;
    const mockWindow = {
      innerWidth: 1200,
      innerHeight: 800,
      matchMedia: () => ({
        matches: false,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }),
      addEventListener: () => {
        listenerAdds += 1;
      },
      removeEventListener: () => undefined,
      requestAnimationFrame: () => {
        rafCalls += 1;
        return rafCalls;
      },
      cancelAnimationFrame: () => {
        cancelCalls += 1;
      },
    };
    const mockDocument = {
      visibilityState: 'visible',
      documentElement: {
        addEventListener: () => {
          listenerAdds += 1;
        },
        removeEventListener: () => undefined,
      },
    };

    withGlobalOverride('window', mockWindow, () => {
      withGlobalOverride('document', mockDocument, () => {
        const stopStill = mountStageParallaxRig({
          hostEl,
          enabled: true,
          paused: false,
          still: true,
          angleRef: { current: 45 },
          saveData: false,
        });
        assert.equal(stopStill, undefined);
        assert.equal(rafCalls, 0);
        assert.equal(listenerAdds, 0);
        assert.equal(styleProps.get('--stage-px'), '0px');
        assert.equal(styleProps.get('--stage-py'), '0px');

        const stopActive = mountStageParallaxRig({
          hostEl,
          enabled: true,
          paused: false,
          still: false,
          angleRef: { current: 0 },
          saveData: false,
        });
        assert.equal(typeof stopActive, 'function');
        assert.equal(rafCalls, 1);
        stopActive?.();
        assert.equal(cancelCalls, 1);
      });
    });

    const idleOffset = computeStageParallaxOffset({
      angleScrollDeg: 0,
      pointerNormX: 0,
      pointerNormY: 0,
      gyroNormX: 0,
      gyroNormY: 0,
      elapsedSec: 1.5,
      pointerActive: false,
      gyroActive: false,
      reducedMotion: false,
      isCompact: false,
    });
    assert.notEqual(idleOffset.px, 0);
    assert.notEqual(idleOffset.py, 0);
  });

  it('never mounts the character relight canvas when stage is still', () => {
    assert.equal(
      shouldMountCharacterRelightCanvas({
        stageStill: true,
        relightMountReady: true,
        embedVisible: true,
        isIosSafari: false,
      }),
      false
    );
    assert.equal(
      shouldMountCharacterRelightCanvas({
        stageStill: false,
        relightMountReady: true,
        embedVisible: true,
        isIosSafari: false,
      }),
      true
    );
    assert.equal(
      shouldMountCharacterRelightCanvas({
        stageStill: false,
        relightMountReady: true,
        embedVisible: false,
        isIosSafari: true,
      }),
      false
    );
    assert.equal(
      shouldMountCharacterRelightCanvas({
        stageStill: false,
        relightMountReady: true,
        embedVisible: false,
        isIosSafari: false,
      }),
      true
    );
  });
});

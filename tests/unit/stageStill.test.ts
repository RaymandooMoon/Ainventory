import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import {
  detectSoftwareWebGlFromContext,
  isStageStillImmediate,
  peekCachedSoftwareWebGl,
  peekCachedStageStill,
  probeStageStillSoftwareWebGl,
  resetStageStillStateForTests,
  shouldMountCharacterRelightCanvas,
} from '../../src/utils/webglCapabilities.ts';
import {
  computeStageParallaxOffset,
  mountStageParallaxRig,
  shouldRunStageParallaxRig,
} from '../../src/hooks/useStageParallaxRig.ts';

function createMockGl(
  rendererName: string,
  opts?: { onLoseContext?: () => void; throwOnGetParameter?: boolean }
): WebGLRenderingContext {
  const ext = { UNMASKED_RENDERER_WEBGL: 0x9246 };
  return {
    RENDERER: 0x1f01,
    getExtension: (name: string) => {
      if (name === 'WEBGL_debug_renderer_info') return ext;
      if (name === 'WEBGL_lose_context') {
        return { loseContext: () => opts?.onLoseContext?.() };
      }
      return null;
    },
    getParameter: (param: number) => {
      if (opts?.throwOnGetParameter) throw new Error('gl failed');
      return param === 0x9246 || param === 0x1f01 ? rendererName : '';
    },
  } as unknown as WebGLRenderingContext;
}

function createMockDocument(gl: WebGLRenderingContext | null) {
  let createCanvasCount = 0;
  let lastCanvas: { width: number; height: number } | null = null;
  const mockDocument = {
    createElement: () => {
      createCanvasCount += 1;
      const canvas = {
        width: 300,
        height: 150,
        getContext: (kind: string) => (kind === 'webgl2' ? gl : null),
      };
      lastCanvas = canvas;
      return canvas;
    },
  };
  return {
    mockDocument,
    getCreateCanvasCount: () => createCanvasCount,
    getLastCanvas: () => lastCanvas,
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

describe('stage still software renderer detection', () => {
  it('classifies software renderer names as still and hardware GPUs as active', () => {
    for (const swName of [
      'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)))',
      'llvmpipe (LLVM 15.0.7, 256 bits)',
      'softpipe',
      'Microsoft Basic Render Driver',
    ]) {
      resetStageStillStateForTests();
      const { mockDocument } = createMockDocument(createMockGl(swName));
      withGlobalOverride('document', mockDocument, () => {
        assert.equal(probeStageStillSoftwareWebGl(), true);
        assert.equal(peekCachedStageStill(), true);
        assert.equal(isStageStillImmediate(), true);
      });
    }

    resetStageStillStateForTests();
    const { mockDocument } = createMockDocument(createMockGl('Apple M3 Pro'));
    withGlobalOverride('document', mockDocument, () => {
      assert.equal(probeStageStillSoftwareWebGl(), false);
      assert.equal(peekCachedStageStill(), false);
      assert.equal(isStageStillImmediate(), false);
    });
  });

  it('probes once into its own cache, releases the context, and leaves peekCachedSoftwareWebGl untouched', () => {
    let loseContextCount = 0;
    const hwGl = createMockGl('NVIDIA GeForce RTX 4080', {
      onLoseContext: () => {
        loseContextCount += 1;
      },
    });
    const doc = createMockDocument(hwGl);

    withGlobalOverride('document', doc.mockDocument, () => {
      assert.equal(isStageStillImmediate(), false);
      assert.equal(doc.getCreateCanvasCount(), 0);
      assert.equal(peekCachedStageStill(), null);
      assert.equal(peekCachedSoftwareWebGl(), null);

      assert.equal(probeStageStillSoftwareWebGl(), false);
      assert.equal(probeStageStillSoftwareWebGl(), false);
      assert.equal(peekCachedStageStill(), false);
      assert.equal(peekCachedSoftwareWebGl(), null);
    });

    assert.equal(doc.getCreateCanvasCount(), 1);
    assert.equal(loseContextCount, 1);
    assert.equal(doc.getLastCanvas()?.width, 0);
    assert.equal(doc.getLastCanvas()?.height, 0);

    // Existing WebGL cache remains independent.
    assert.equal(detectSoftwareWebGlFromContext(createMockGl('SwiftShader')), true);
    assert.equal(peekCachedSoftwareWebGl(), true);
    assert.equal(peekCachedStageStill(), false);
  });

  it('releases the probe context even when reading the renderer name throws', () => {
    let loseContextCount = 0;
    const failingGl = createMockGl('', {
      throwOnGetParameter: true,
      onLoseContext: () => {
        loseContextCount += 1;
      },
    });
    const doc = createMockDocument(failingGl);

    withGlobalOverride('document', doc.mockDocument, () => {
      // Unknown is not "software": the stage moves, and nothing is kept.
      assert.equal(probeStageStillSoftwareWebGl(), false);
      assert.equal(peekCachedStageStill(), null);
      assert.equal(peekCachedSoftwareWebGl(), null);
    });

    assert.equal(doc.getCreateCanvasCount(), 1);
    assert.equal(loseContextCount, 1);
    assert.equal(doc.getLastCanvas()?.width, 0);
    assert.equal(doc.getLastCanvas()?.height, 0);
  });

  it('never marks a stage still by low core count, memory, or sessionStorage', () => {
    const doc = createMockDocument(createMockGl('Apple M3'));
    const throwingWindow = {
      get sessionStorage() {
        throw new Error('sessionStorage must not be accessed');
      },
    };
    withGlobalOverride('window', throwingWindow, () => {
      withGlobalOverride('document', doc.mockDocument, () => {
        withGlobalOverride('navigator', { hardwareConcurrency: 1, deviceMemory: 1 }, () => {
          assert.equal(probeStageStillSoftwareWebGl(), false);
          assert.equal(isStageStillImmediate(), false);
        });
      });
    });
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

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  CUTOUT_ABORT_PROVIDER_ID,
  OnDeviceMlCutoutProvider,
  isAbortedCutoutAsset,
  runOnDeviceMlCutout,
  runOnDeviceMlCutoutWithDeadline,
  type BackgroundRemovalProvider,
  type ProcessedGarmentAsset,
} from '../../src/services/backgroundRemovalService.ts';
import { runExclusiveImglyTask } from '../../src/services/cutoutService.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function flushMicrotasks(turns = 6): Promise<void> {
  return new Promise((resolve) => {
    let remaining = turns;
    const step = () => {
      if (remaining <= 0) {
        resolve();
        return;
      }
      remaining -= 1;
      queueMicrotask(step);
    };
    step();
  });
}

function createFakeFallback() {
  let calls = 0;
  const provider: BackgroundRemovalProvider = {
    id: 'fake-fallback',
    async process(): Promise<ProcessedGarmentAsset> {
      calls += 1;
      throw new Error('Fallback must not run on abort');
    },
  };
  return { provider, getCalls: () => calls };
}

function installFakeCanvasDocument(hooks?: {
  onGetImageData?: () => void;
  onToDataUrl?: () => void;
}) {
  const globalAny = globalThis as unknown as {
    document?: unknown;
  };
  const previousDocument = globalAny.document;
  const counts = {
    drawImage: 0,
    getImageData: 0,
    toDataUrl: 0,
  };

  globalAny.document = {
    createElement(tag: string) {
      assert.equal(tag, 'canvas');
      return {
        width: 0,
        height: 0,
        getContext() {
          return {
            imageSmoothingEnabled: false,
            imageSmoothingQuality: 'low',
            clearRect() {},
            drawImage() {
              counts.drawImage += 1;
            },
            getImageData(_x: number, _y: number, w: number, h: number) {
              counts.getImageData += 1;
              hooks?.onGetImageData?.();
              const data = new Uint8ClampedArray(Math.max(1, w * h) * 4);
              data[3] = 255;
              return { data };
            },
          };
        },
        toDataURL() {
          counts.toDataUrl += 1;
          hooks?.onToDataUrl?.();
          return 'data:image/webp;base64,FAKE';
        },
      };
    },
  };

  return {
    counts,
    restore() {
      if (previousDocument === undefined) {
        delete globalAny.document;
      } else {
        globalAny.document = previousDocument;
      }
    },
  };
}

describe('Background removal abort and serialization', () => {
  it('returns aborted result without importing when already aborted before start', async () => {
    const controller = new AbortController();
    controller.abort('already_closed');

    let importCalls = 0;
    let removeCalls = 0;
    const fallback = createFakeFallback();
    const provider = new OnDeviceMlCutoutProvider({
      fallback: fallback.provider,
      loadModule: async () => {
        importCalls += 1;
        return {
          removeBackground: async () => {
            removeCalls += 1;
            return new Blob(['x'], { type: 'image/png' });
          },
        };
      },
    });

    const providerResult = await provider.process('data:image/jpeg;base64,AAAA', {
      signal: controller.signal,
    });
    assert.equal(isAbortedCutoutAsset(providerResult), true);
    assert.equal(providerResult.aborted, true);
    assert.equal(providerResult.providerId, CUTOUT_ABORT_PROVIDER_ID);
    assert.equal(providerResult.cutoutDataUrl, '');
    assert.equal(providerResult.abortReason, 'already_closed');
    assert.equal(importCalls, 0);
    assert.equal(removeCalls, 0);
    assert.equal(fallback.getCalls(), 0);

    const directResult = await runOnDeviceMlCutout('data:image/jpeg;base64,AAAA', {
      signal: controller.signal,
    });
    assert.equal(isAbortedCutoutAsset(directResult), true);
    assert.equal(directResult.cutoutDataUrl, '');
  });

  it('stops after dynamic import when aborted before model fetch and inference', async () => {
    const controller = new AbortController();
    let importCalls = 0;
    let removeCalls = 0;
    let decodeCalls = 0;
    const fallback = createFakeFallback();

    const provider = new OnDeviceMlCutoutProvider({
      fallback: fallback.provider,
      loadModule: async () => {
        importCalls += 1;
        controller.abort('closed_after_import');
        return {
          removeBackground: async () => {
            removeCalls += 1;
            return new Blob(['x'], { type: 'image/png' });
          },
        };
      },
      decodeBlob: async () => {
        decodeCalls += 1;
        return { naturalWidth: 32, naturalHeight: 32 } as HTMLImageElement;
      },
    });

    const res = await provider.process('data:image/jpeg;base64,AAAA', {
      signal: controller.signal,
    });
    assert.equal(isAbortedCutoutAsset(res), true);
    assert.equal(importCalls, 1);
    assert.equal(removeCalls, 0);
    assert.equal(decodeCalls, 0);
    assert.equal(fallback.getCalls(), 0);
  });

  it('passes fetchArgs signal without proxyToWorker and stops before decode if aborted during inference', async () => {
    const controller = new AbortController();
    const captured: {
      config: { fetchArgs?: { signal: AbortSignal }; proxyToWorker?: unknown } | null;
    } = { config: null };
    let decodeCalls = 0;
    const inferenceDeferred = createDeferred<Blob>();
    const fallback = createFakeFallback();
    const fakeDoc = installFakeCanvasDocument();

    try {
      const provider = new OnDeviceMlCutoutProvider({
        fallback: fallback.provider,
        loadModule: async () => ({
          removeBackground: async (_src, cfg) => {
            captured.config = cfg;
            return inferenceDeferred.promise;
          },
        }),
        decodeBlob: async () => {
          decodeCalls += 1;
          return { naturalWidth: 32, naturalHeight: 32 } as HTMLImageElement;
        },
      });

      const pending = provider.process('data:image/jpeg;base64,AAAA', {
        signal: controller.signal,
      });
      await flushMicrotasks();

      assert.ok(captured.config);
      assert.deepEqual(captured.config.fetchArgs, {
        signal: controller.signal,
      });
      assert.equal(Object.prototype.hasOwnProperty.call(captured.config, 'proxyToWorker'), false);

      controller.abort('timeout');
      const res = await pending;
      assert.equal(isAbortedCutoutAsset(res), true);
      assert.equal(decodeCalls, 0);
      assert.equal(fakeDoc.counts.getImageData, 0);
      assert.equal(fakeDoc.counts.toDataUrl, 0);
      assert.equal(fallback.getCalls(), 0);
    } finally {
      inferenceDeferred.resolve(new Blob(['done'], { type: 'image/png' }));
      await flushMicrotasks();
      fakeDoc.restore();
    }
  });

  it('stops between decode, mask work, and encode when aborted at each boundary', async () => {
    const fallback = createFakeFallback();

    // Abort during decode before mask work
    {
      const controller = new AbortController();
      const fakeDoc = installFakeCanvasDocument();
      try {
        const provider = new OnDeviceMlCutoutProvider({
          fallback: fallback.provider,
          loadModule: async () => ({
            removeBackground: async () => new Blob(['png'], { type: 'image/png' }),
          }),
          decodeBlob: async () => {
            controller.abort('during_decode');
            return { naturalWidth: 32, naturalHeight: 32 } as HTMLImageElement;
          },
        });
        const res = await provider.process('data:image/jpeg;base64,AAAA', {
          signal: controller.signal,
        });
        assert.equal(isAbortedCutoutAsset(res), true);
        assert.equal(fakeDoc.counts.drawImage, 0);
        assert.equal(fakeDoc.counts.getImageData, 0);
        assert.equal(fakeDoc.counts.toDataUrl, 0);
      } finally {
        fakeDoc.restore();
      }
    }

    // Abort during mask work before encode
    {
      const controller = new AbortController();
      const fakeDoc = installFakeCanvasDocument({
        onGetImageData: () => {
          controller.abort('during_mask');
        },
      });
      try {
        const provider = new OnDeviceMlCutoutProvider({
          fallback: fallback.provider,
          loadModule: async () => ({
            removeBackground: async () => new Blob(['png'], { type: 'image/png' }),
          }),
          decodeBlob: async () => ({ naturalWidth: 32, naturalHeight: 32 } as HTMLImageElement),
        });
        const res = await provider.process('data:image/jpeg;base64,AAAA', {
          signal: controller.signal,
        });
        assert.equal(isAbortedCutoutAsset(res), true);
        assert.equal(fakeDoc.counts.getImageData, 1);
        assert.equal(fakeDoc.counts.toDataUrl, 0);
      } finally {
        fakeDoc.restore();
      }
    }

    assert.equal(fallback.getCalls(), 0);
  });

  it('queues a second call until an earlier uninterruptible inference finishes and skips queued aborts', async () => {
    const firstInference = createDeferred<Blob>();
    const order: string[] = [];
    const fallback = createFakeFallback();
    const fakeDoc = installFakeCanvasDocument();

    try {
      const controller1 = new AbortController();
      const controller2 = new AbortController();
      const controller3 = new AbortController();

      const makeProvider = (label: string, inference: () => Promise<Blob>) =>
        new OnDeviceMlCutoutProvider({
          fallback: fallback.provider,
          loadModule: async () => {
            order.push(`import:${label}`);
            return {
              removeBackground: async () => {
                order.push(`run:${label}`);
                return inference();
              },
            };
          },
          decodeBlob: async () => ({ naturalWidth: 32, naturalHeight: 32 } as HTMLImageElement),
        });

      const p1 = makeProvider('first', () => firstInference.promise).process(
        'data:image/jpeg;base64,1111',
        { signal: controller1.signal }
      );
      await flushMicrotasks();
      assert.deepEqual(order, ['import:first', 'run:first']);

      // Caller 1 stops waiting, while its main-thread inference is still unresolved.
      controller1.abort('timeout_first');
      const r1 = await p1;
      assert.equal(isAbortedCutoutAsset(r1), true);

      // Caller 2 queues behind the still-running first inference.
      const p2 = makeProvider('second', async () => new Blob(['2'], { type: 'image/png' })).process(
        'data:image/jpeg;base64,2222',
        { signal: controller2.signal }
      );
      // Caller 3 queues and aborts before getting the slot.
      const p3 = makeProvider('third', async () => new Blob(['3'], { type: 'image/png' })).process(
        'data:image/jpeg;base64,3333',
        { signal: controller3.signal }
      );
      await flushMicrotasks();
      assert.deepEqual(order, ['import:first', 'run:first']);

      controller3.abort('closed_while_waiting');
      const r3 = await p3;
      assert.equal(isAbortedCutoutAsset(r3), true);

      // Once the first inference finishes, caller 2 runs and caller 3 is skipped.
      firstInference.resolve(new Blob(['1'], { type: 'image/png' }));
      const r2 = await p2;
      assert.equal(isAbortedCutoutAsset(r2), false);
      assert.equal(r2.providerId, 'ondevice-ml-cutout-v1');
      assert.equal(r2.cutoutDataUrl, 'data:image/webp;base64,FAKE');
      assert.deepEqual(order, ['import:first', 'run:first', 'import:second', 'run:second']);
      assert.equal(fallback.getCalls(), 0);
    } finally {
      firstInference.resolve(new Blob(['1'], { type: 'image/png' }));
      await flushMicrotasks();
      fakeDoc.restore();
    }
  });

  it('releases the shared queue slot after a failed task', async () => {
    await assert.rejects(
      runExclusiveImglyTask(async () => {
        throw new Error('boom');
      }),
      /boom/
    );
    const next = await runExclusiveImglyTask(async () => 'ok');
    assert.deepEqual(next, { aborted: false, value: 'ok' });
  });

  it('ends the work itself at the deadline and when the caller closes, not only the wait', async () => {
    const run = (signals: AbortSignal[]) =>
      ((_source: unknown, options?: { signal?: AbortSignal }) => {
        signals.push(options!.signal!);
        return new Promise((resolve) => {
          options!.signal!.addEventListener('abort', () => resolve({ aborted: true, cutoutDataUrl: '' }));
        });
      }) as unknown as typeof runOnDeviceMlCutout;

    const late: AbortSignal[] = [];
    assert.equal(await runOnDeviceMlCutoutWithDeadline('photo', {}, 5, undefined, run(late)), null);
    assert.equal(late[0].aborted, true);

    const closed: AbortSignal[] = [];
    const sheet = new AbortController();
    const pending = runOnDeviceMlCutoutWithDeadline('photo', {}, 60_000, sheet.signal, run(closed));
    sheet.abort('closed');
    assert.equal(await pending, null);
    assert.equal(closed[0].aborted, true);
    assert.equal(await runOnDeviceMlCutoutWithDeadline('photo', {}, 5, sheet.signal, run(closed)), null);
    assert.equal(closed.length, 1);
  });

  it('stops the add-clothes photo work on close, on a new photo and on a new run', () => {
    const src = fs.readFileSync(path.join(REPO_ROOT, 'src/components/AddGarmentModal.jsx'), 'utf8');
    for (const reason of ['closed', 'photo-changed', 'new-run']) {
      assert.ok(src.includes(`cutoutAbortRef.current?.abort('${reason}')`), reason);
    }
    // Two cutouts, the analysis request and its repeats.
    assert.equal(src.split('signal: cutoutController.signal').length - 1, 4);
  });

  it('wires StoreQuickCheckModal to abort on timeout, close, unmount, reset, and newer photo', () => {
    const modalSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/StoreQuickCheckModal.tsx'),
      'utf8'
    );
    assert.match(modalSrc, /runOnDeviceMlCutoutWithDeadline\([\s\S]*?3500,\s*cutoutController\.signal/);
    assert.match(modalSrc, /if \(!open\)\s*\{[\s\S]*?abortActiveCutout\('modal_closed'\)/);
    assert.match(modalSrc, /cutoutAbortRef\.current\?\.abort\('unmount'\)/);
    assert.match(modalSrc, /abortActiveCutout\('reset'\)/);
    assert.match(modalSrc, /abortActiveCutout\('superseded'\)/);
  });
});

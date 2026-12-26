import type { Config } from '@imgly/background-removal';
import {
  backendFromEvidence,
  classifyError,
  isFallbackAdapter,
  recordProgressTotal,
  type AdapterProbe,
  type CutoutWay,
  type FailureReason,
} from './cutoutSpeedStats.ts';

interface GpuAdapterInfo {
  vendor?: string;
  architecture?: string;
  description?: string;
  isFallbackAdapter?: boolean;
}

interface GpuAdapterLike {
  isFallbackAdapter?: boolean;
  features?: { has?(feature: string): boolean };
  info?: GpuAdapterInfo;
  requestAdapterInfo?(): Promise<GpuAdapterInfo>;
}

interface NavigatorWithGpu extends Omit<Navigator, 'gpu'> {
  gpu?: {
    requestAdapter?(): Promise<GpuAdapterLike | null>;
  };
}

let gpuSubmitCount = 0;
let gpuSubmitCountable = false;

// Wrap before importing or calling the package so every GPU submission is counted.
function installGpuSubmitCounter(): void {
  try {
    const gpuQueue = (globalThis as { GPUQueue?: { prototype?: { submit?: unknown } } }).GPUQueue;
    const proto = gpuQueue?.prototype;
    if (!proto || typeof proto.submit !== 'function') return;
    const originalSubmit = proto.submit as (...args: unknown[]) => unknown;
    proto.submit = function wrappedSubmit(this: unknown, ...args: unknown[]): unknown {
      gpuSubmitCount += 1;
      return originalSubmit.apply(this, args);
    };
    gpuSubmitCountable = proto.submit !== originalSubmit;
  } catch {
    // Never throw when GPUQueue is missing or non-writable.
  }
}

installGpuSubmitCounter();

interface RunRequestMessage {
  way: CutoutWay;
  image: Blob;
}

function isBlobLike(value: unknown): value is Blob {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<Blob>;
  return (
    typeof candidate.size === 'number' &&
    typeof candidate.type === 'string' &&
    typeof candidate.arrayBuffer === 'function'
  );
}

function isRunRequest(value: unknown): value is RunRequestMessage {
  if (typeof value !== 'object' || value === null) return false;
  const data = value as Record<string, unknown>;
  return (data.way === 'cpu' || data.way === 'gpu') && isBlobLike(data.image);
}

function postToParent(payload: Record<string, unknown>): void {
  if (!window.parent || window.parent === window) return;
  window.parent.postMessage(payload, window.location.origin);
}

async function probeWebGpu(): Promise<AdapterProbe> {
  const empty: AdapterProbe = {
    available: false,
    shaderF16: false,
    fallback: false,
    named: false,
    vendor: '',
    architecture: '',
  };
  const nav = navigator as unknown as NavigatorWithGpu;
  if (!nav.gpu || typeof nav.gpu.requestAdapter !== 'function') {
    return empty;
  }
  try {
    const adapter = await nav.gpu.requestAdapter();
    if (!adapter) {
      return empty;
    }
    const shaderF16 = Boolean(adapter.features?.has?.('shader-f16'));
    let vendor = typeof adapter.info?.vendor === 'string' ? adapter.info.vendor : '';
    let architecture =
      typeof adapter.info?.architecture === 'string' ? adapter.info.architecture : '';
    let description =
      typeof adapter.info?.description === 'string' ? adapter.info.description : '';
    let infoIsFallbackAdapter = adapter.info?.isFallbackAdapter === true;
    if (
      (!vendor || !architecture || !description) &&
      typeof adapter.requestAdapterInfo === 'function'
    ) {
      try {
        const info = await adapter.requestAdapterInfo();
        if (!vendor && typeof info?.vendor === 'string') vendor = info.vendor;
        if (!architecture && typeof info?.architecture === 'string') {
          architecture = info.architecture;
        }
        if (!description && typeof info?.description === 'string') {
          description = info.description;
        }
        if (info?.isFallbackAdapter === true) {
          infoIsFallbackAdapter = true;
        }
      } catch {
        // Older browsers may reject adapter info reads; keep probe alive.
      }
    }
    const fallback = isFallbackAdapter({
      isFallbackAdapter: adapter.isFallbackAdapter,
      infoIsFallbackAdapter,
      vendor,
      architecture,
      description,
    });
    return {
      available: true,
      shaderF16,
      fallback,
      named: Boolean(vendor || architecture || description) || adapter.isFallbackAdapter === false,
      vendor,
      architecture,
    };
  } catch {
    return empty;
  }
}

let started = false;
let gpuLostDetected = false;

window.addEventListener('unhandledrejection', (event: PromiseRejectionEvent) => {
  if (classifyError(event.reason, 'runtime') === 'gpu-lost') {
    gpuLostDetected = true;
  }
});

async function runBenchmark(way: CutoutWay, image: Blob): Promise<void> {
  let currentStage = 'probe';
  const bytesByKey = new Map<string, number>();
  let totalBytes = 0;
  let lastProgressPost = 0;

  const adapter = await probeWebGpu();
  postToParent({ type: 'progress', way, stage: 'probe', bytes: 0, adapter });

  if (way === 'gpu' && !adapter.available) {
    postToParent({
      type: 'result',
      ok: false,
      way,
      stage: 'probe',
      reason: 'no-webgpu' satisfies FailureReason,
      adapter,
    });
    return;
  }

  const config: Config = {
    device: way,
    model: 'isnet_fp16',
    output: {
      format: 'image/png',
      quality: 0.92,
    },
    progress: (key: string, current: number, total: number) => {
      totalBytes = recordProgressTotal(bytesByKey, key, total);
      const now = performance.now();
      if (now - lastProgressPost >= 80 || (total > 0 && current >= total)) {
        lastProgressPost = now;
        postToParent({
          type: 'progress',
          way,
          stage: currentStage,
          key,
          current,
          total,
          bytes: totalBytes,
        });
      }
    },
  };

  try {
    currentStage = 'preload';
    postToParent({ type: 'progress', way, stage: currentStage, bytes: totalBytes });
    const { preload, removeBackground } = await import('@imgly/background-removal');
    const prepStart = performance.now();
    await preload(config);
    const prepMs = performance.now() - prepStart;

    currentStage = 'first';
    postToParent({ type: 'progress', way, stage: currentStage, bytes: totalBytes });
    const firstStart = performance.now();
    let finalBlob: Blob = await removeBackground(image, config);
    const firstMs = performance.now() - firstStart;

    currentStage = 'warmup';
    postToParent({ type: 'progress', way, stage: currentStage, bytes: totalBytes });
    await removeBackground(image, config);

    const runsMs: number[] = [];
    const runSubmits: number[] = [];
    for (let i = 0; i < 3; i += 1) {
      currentStage = `run-${i + 1}`;
      postToParent({ type: 'progress', way, stage: currentStage, bytes: totalBytes });
      const submitsBefore = gpuSubmitCount;
      const runStart = performance.now();
      finalBlob = await removeBackground(image, config);
      runsMs.push(performance.now() - runStart);
      runSubmits.push(gpuSubmitCount - submitsBefore);
    }

    const gpuSubmits = runSubmits.reduce((sum, count) => sum + count, 0);

    if (gpuLostDetected && way === 'gpu') {
      postToParent({
        type: 'result',
        ok: false,
        way,
        stage: currentStage,
        reason: 'gpu-lost' satisfies FailureReason,
        adapter,
      });
      return;
    }

    const backend = backendFromEvidence({
      gpuExists: 'gpu' in navigator,
      countable: gpuSubmitCountable,
      runSubmits,
      fallback: adapter.fallback,
      adapterNamed: adapter.named,
    });
    postToParent({
      type: 'result',
      ok: true,
      way,
      prepMs,
      bytes: totalBytes,
      firstMs,
      runsMs: [runsMs[0], runsMs[1], runsMs[2]],
      backend,
      gpuSubmits,
      adapter,
      blob: finalBlob,
    });
  } catch (error) {
    const reason: FailureReason =
      gpuLostDetected && way === 'gpu'
        ? 'gpu-lost'
        : classifyError(error, currentStage);
    postToParent({
      type: 'result',
      ok: false,
      way,
      stage: currentStage,
      reason,
      adapter,
    });
  }
}

window.addEventListener('message', (event: MessageEvent) => {
  if (event.origin !== window.location.origin) return;
  if (!window.parent || window.parent === window || event.source !== window.parent) return;
  if (started) return;
  if (!isRunRequest(event.data)) {
    postToParent({
      type: 'result',
      ok: false,
      way: 'cpu',
      stage: 'init',
      reason: 'invalid-message' satisfies FailureReason,
    });
    return;
  }
  started = true;
  void runBenchmark(event.data.way, event.data.image);
});

postToParent({ type: 'ready' });

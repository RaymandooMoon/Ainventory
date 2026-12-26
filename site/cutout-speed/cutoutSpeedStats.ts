export type CutoutWay = 'cpu' | 'gpu';

/** 'mixed': not every measured run used the GPU. 'webgpu-unnamed': the browser doesn't say which chip. 'unknown': no proof. */
export type BackendKind =
  | 'webgpu'
  | 'webgpu-software'
  | 'webgpu-unnamed'
  | 'mixed'
  | 'wasm'
  | 'unknown';

export type FailureReason =
  | 'no-webgpu'
  | 'oom'
  | 'load-error'
  | 'gpu-lost'
  | 'timeout'
  | 'invalid-message'
  | 'unknown';

export interface AdapterProbe {
  available: boolean;
  shaderF16: boolean;
  fallback: boolean;
  named: boolean;
  vendor: string;
  architecture: string;
}

export interface FallbackProbeInput {
  isFallbackAdapter?: boolean;
  infoIsFallbackAdapter?: boolean;
  vendor?: string;
  architecture?: string;
  description?: string;
}

export interface BackendEvidence {
  /** The browser has WebGPU at all. */
  gpuExists: boolean;
  /** The page could count what is handed to the GPU. */
  countable: boolean;
  /** Hand-overs during each measured run. */
  runSubmits: readonly number[];
  fallback: boolean;
  /** The adapter gave its name or said that it is no fallback. */
  adapterNamed: boolean;
}

export interface RunPhotoInfo {
  label: string;
  width: number;
  height: number;
}

export interface WaySummaryOk {
  ok: true;
  way: CutoutWay;
  prepMs: number;
  bytes: number;
  firstMs: number;
  runsMs: [number, number, number];
  backend: BackendKind;
  gpuSubmits: number;
  adapter: AdapterProbe;
}

export interface WaySummaryFail {
  ok: false;
  way: CutoutWay;
  stage: string;
  reason: FailureReason;
}

export type WaySummary = WaySummaryOk | WaySummaryFail;

export interface DiffResult {
  total: number;
  diffCount: number;
  percent: number;
  mask: Uint8ClampedArray;
}

export interface FormatResultLineInput {
  timestamp: string;
  userAgent: string;
  cores: number;
  crossOriginIsolated: boolean;
  adapter: AdapterProbe;
  photoLabel: string;
  photoWidth: number;
  photoHeight: number;
  order: readonly [CutoutWay, CutoutWay];
  results: Partial<Record<CutoutWay, WaySummary>>;
  diffPercent: number | null;
}

export function median(values: readonly number[]): number {
  const finite = values.filter((v) => Number.isFinite(v));
  if (finite.length === 0) return Number.NaN;
  const sorted = [...finite].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid];
  }
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

function formatMultiplier(ratio: number): string {
  const raw = ratio >= 10 ? ratio.toFixed(1) : ratio.toFixed(2);
  return raw.replace(/\.?0+$/, '');
}

export function ratioText(cpuMedianMs: number, gpuMedianMs: number): string {
  if (
    !Number.isFinite(cpuMedianMs) ||
    !Number.isFinite(gpuMedianMs) ||
    cpuMedianMs <= 0 ||
    gpuMedianMs <= 0
  ) {
    return '비교할 수 없어요.';
  }
  const fast = Math.min(cpuMedianMs, gpuMedianMs);
  const slow = Math.max(cpuMedianMs, gpuMedianMs);
  const ratio = slow / fast;
  if (ratio <= 1.1) {
    return '차이가 10% 안쪽이에요';
  }
  const fasterLabel = gpuMedianMs < cpuMedianMs ? 'WebGPU' : 'CPU';
  return `${fasterLabel}가 ${formatMultiplier(ratio)}배 빨라요`;
}

export function pickOrder(runIndex: number): [CutoutWay, CutoutWay] {
  const normalized = Number.isFinite(runIndex) ? Math.abs(Math.trunc(runIndex)) : 0;
  return normalized % 2 === 0 ? ['cpu', 'gpu'] : ['gpu', 'cpu'];
}

export interface CutoutRunState {
  photo: RunPhotoInfo | null;
  order: [CutoutWay, CutoutWay];
  results: Partial<Record<CutoutWay, WaySummary>>;
  diffPercent: number | null;
}

export function createEmptyRunState(): CutoutRunState {
  return {
    photo: null,
    order: ['cpu', 'gpu'],
    results: {},
    diffPercent: null,
  };
}

export function isFallbackAdapter(input: FallbackProbeInput): boolean {
  if (input.isFallbackAdapter === true || input.infoIsFallbackAdapter === true) {
    return true;
  }
  const combined = [input.vendor ?? '', input.architecture ?? '', input.description ?? '']
    .join(' ')
    .toLowerCase();
  return /swiftshader|llvmpipe|software|basic render/.test(combined);
}

export function backendFromEvidence(evidence: BackendEvidence): BackendKind {
  if (!evidence.gpuExists) return 'wasm';
  if (!evidence.countable || evidence.runSubmits.length === 0) return 'unknown';
  const onGpu = evidence.runSubmits.filter((count) => count > 0).length;
  if (onGpu === 0) return 'wasm';
  if (onGpu < evidence.runSubmits.length) return 'mixed';
  if (evidence.fallback) return 'webgpu-software';
  return evidence.adapterNamed ? 'webgpu' : 'webgpu-unnamed';
}

export function backendLabel(backend: BackendKind): string {
  if (backend === 'webgpu') return 'WebGPU';
  if (backend === 'webgpu-software') return 'WebGPU(소프트웨어)';
  if (backend === 'webgpu-unnamed') return 'WebGPU(칩 확인 안 됨)';
  if (backend === 'mixed') return '섞임(WebGPU와 CPU)';
  if (backend === 'unknown') return '확인 안 됨';
  return 'CPU(WASM)';
}

export function comparisonLine(cpu?: WaySummary, gpu?: WaySummary): string | null {
  if (!cpu?.ok || !gpu?.ok) {
    return null;
  }
  if (cpu.backend !== 'wasm' || gpu.backend !== 'webgpu') {
    return 'WebGPU로 처리됐는지 확인되지 않아 속도를 비교하지 않아요.';
  }
  return ratioText(median(cpu.runsMs), median(gpu.runsMs));
}

export function diffPixels(
  a: ArrayLike<number>,
  b: ArrayLike<number>,
  threshold = 24
): DiffResult {
  if (a.length !== b.length || a.length % 4 !== 0) {
    throw new Error('Pixel buffers must have identical RGBA length');
  }
  const total = a.length / 4;
  const mask = new Uint8ClampedArray(a.length);
  let diffCount = 0;

  for (let i = 0; i < a.length; i += 4) {
    const aAlpha = a[i + 3];
    const bAlpha = b[i + 3];
    const af = aAlpha / 255;
    const bf = bAlpha / 255;
    const dr = Math.abs(a[i] * af - b[i] * bf);
    const dg = Math.abs(a[i + 1] * af - b[i + 1] * bf);
    const db = Math.abs(a[i + 2] * af - b[i + 2] * bf);
    const da = Math.abs(aAlpha - bAlpha);
    const maxDiff = Math.max(dr, dg, db, da);

    if (maxDiff > threshold) {
      diffCount += 1;
      mask[i] = 255;
      mask[i + 1] = 0;
      mask[i + 2] = 0;
      mask[i + 3] = 255;
    }
  }

  return {
    total,
    diffCount,
    percent: total === 0 ? 0 : (diffCount / total) * 100,
    mask,
  };
}

export function reasonText(reason: string): string {
  switch (reason) {
    case 'no-webgpu':
      return '이 브라우저는 WebGPU를 지원하지 않아요.';
    case 'oom':
      return '메모리가 모자라 멈췄어요. 다른 앱과 탭을 닫고 다시 해 주세요.';
    case 'load-error':
      return '파일을 받지 못했어요. 인터넷을 확인해 주세요.';
    case 'gpu-lost':
      return 'GPU 작업이 중간에 끊겼어요.';
    case 'timeout':
      return '3분 동안 진행이 없어 멈췄어요.';
    default:
      return '처리 중에 문제가 생겼어요. 다시 시도해 주세요.';
  }
}

export function recordProgressTotal(
  totals: Map<string, number>,
  key: string,
  total: number
): number {
  if (key.startsWith('fetch:') && Number.isFinite(total) && total > 0) {
    totals.set(key, total);
  }
  let sum = 0;
  for (const value of totals.values()) {
    sum += value;
  }
  return sum;
}

export function classifyError(error: unknown, stage: string): FailureReason {
  const message =
    error instanceof Error
      ? `${error.name}: ${error.message}`
      : typeof error === 'string'
        ? error
        : String(error ?? '');
  if (/no-webgpu|webgpu.*not.*supported|no.*adapter/i.test(message)) {
    return 'no-webgpu';
  }
  if (/timeout|timed out/i.test(message)) {
    return 'timeout';
  }
  if (
    /device.*lost|lost.*device|context.*lost|gpu.*lost|gpudevicelost/i.test(
      message
    )
  ) {
    return 'gpu-lost';
  }
  if (
    /out of memory|\boom\b|memory access out of bounds|cannot allocate|std::bad_alloc|allocation failed|array buffer.*alloc/i.test(
      message
    ) ||
    (error instanceof RangeError && /memory|alloc|buffer/i.test(message))
  ) {
    return 'oom';
  }
  if (
    stage === 'preload' ||
    /failed to fetch|networkerror|load failed|download|http\s*[45]\d\d|\b404\b|cannot load|wasm.*fetch/i.test(
      message
    )
  ) {
    return 'load-error';
  }
  return 'unknown';
}

export function parseDeviceSummary(userAgent: string): string {
  const ua = userAgent || '';
  let os = 'UnknownOS';
  const iosMatch = ua.match(/iPhone OS (\d+[_\d]*)/i);
  const ipadMatch = ua.match(/iPad.*OS (\d+[_\d]*)/i);
  const androidMatch = ua.match(/Android (\d+(?:\.\d+)?)/i);
  const macMatch = ua.match(/Mac OS X (\d+[_\d]*)/i);
  const winMatch = ua.match(/Windows NT (\d+\.\d+)/i);

  if (iosMatch) {
    os = `iOS ${iosMatch[1].replace(/_/g, '.')}`;
  } else if (ipadMatch) {
    os = `iPadOS ${ipadMatch[1].replace(/_/g, '.')}`;
  } else if (androidMatch) {
    os = `Android ${androidMatch[1]}`;
  } else if (macMatch) {
    os = `macOS ${macMatch[1].replace(/_/g, '.')}`;
  } else if (winMatch) {
    os = `Windows ${winMatch[1]}`;
  } else if (/Linux/i.test(ua)) {
    os = 'Linux';
  }

  let browser = 'UnknownBrowser';
  const crios = ua.match(/CriOS\/(\d+)/i);
  const edgios = ua.match(/EdgiOS\/(\d+)/i);
  const fxios = ua.match(/FxiOS\/(\d+)/i);
  const edg = ua.match(/Edg\/(\d+)/i);
  const samsung = ua.match(/SamsungBrowser\/(\d+)/i);
  const opera = ua.match(/OPR\/(\d+)/i);
  const chrome = ua.match(/Chrome\/(\d+)/i);
  const safari = ua.match(/Version\/(\d+(?:\.\d+)?).*Safari/i);
  const firefox = ua.match(/Firefox\/(\d+)/i);

  if (crios) {
    browser = `Chrome iOS ${crios[1]}`;
  } else if (edgios) {
    browser = `Edge iOS ${edgios[1]}`;
  } else if (fxios) {
    browser = `Firefox iOS ${fxios[1]}`;
  } else if (edg) {
    browser = `Edge ${edg[1]}`;
  } else if (samsung) {
    browser = `Samsung ${samsung[1]}`;
  } else if (opera) {
    browser = `Opera ${opera[1]}`;
  } else if (chrome) {
    browser = `Chrome ${chrome[1]}`;
  } else if (safari) {
    browser = `Safari ${safari[1]}`;
  } else if (firefox) {
    browser = `Firefox ${firefox[1]}`;
  }

  return `${browser} / ${os}`;
}

function sanitizeField(value: string): string {
  return value.replace(/[\r\n|]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export function formatBytesMb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0MB';
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}

export function formatMs(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '-';
  return `${Math.round(ms)}ms`;
}

export function formatSeconds(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '-';
  return `${(ms / 1000).toFixed(1)}s`;
}

function formatWayToken(way: CutoutWay, summary?: WaySummary): string {
  if (!summary) return `${way}:none`;
  if (!summary.ok) {
    return `${way}:fail(${sanitizeField(summary.reason)}@${sanitizeField(summary.stage)})`;
  }
  const med = median(summary.runsMs);
  const submitsToken =
    way === 'gpu'
      ? `,submits=${Number.isFinite(summary.gpuSubmits) ? Math.max(0, Math.trunc(summary.gpuSubmits)) : 0}`
      : '';
  return `${way}:first=${Math.round(summary.firstMs)}ms,med=${Math.round(med)}ms,backend=${summary.backend}${submitsToken},mb=${(summary.bytes / (1024 * 1024)).toFixed(1)},prep=${(summary.prepMs / 1000).toFixed(1)}s`;
}

export function formatResultLineForState(
  state: CutoutRunState,
  meta: Omit<
    FormatResultLineInput,
    'photoLabel' | 'photoWidth' | 'photoHeight' | 'order' | 'results' | 'diffPercent'
  >
): string {
  return formatResultLine({
    ...meta,
    photoLabel: state.photo?.label ?? '',
    photoWidth: state.photo?.width ?? 0,
    photoHeight: state.photo?.height ?? 0,
    order: state.order,
    results: state.results,
    diffPercent: state.diffPercent,
  });
}

export function formatResultLine(input: FormatResultLineInput): string {
  const device = sanitizeField(parseDeviceSummary(input.userAgent));
  const cores = Number.isFinite(input.cores) ? Math.max(0, Math.trunc(input.cores)) : 0;
  const coi = input.crossOriginIsolated ? 'yes' : 'no';
  const vendor = sanitizeField(input.adapter.vendor || 'unknown');
  const f16 = input.adapter.shaderF16 ? 'yes' : 'no';
  const photo = sanitizeField(input.photoLabel || '내 사진');
  const width = Number.isFinite(input.photoWidth) ? Math.max(0, Math.trunc(input.photoWidth)) : 0;
  const height = Number.isFinite(input.photoHeight) ? Math.max(0, Math.trunc(input.photoHeight)) : 0;
  const diff =
    input.diffPercent !== null && Number.isFinite(input.diffPercent)
      ? `${input.diffPercent.toFixed(2)}%`
      : 'na';

  return [
    sanitizeField(input.timestamp),
    `${device} cores=${cores} coi=${coi} vendor=${vendor} f16=${f16}`,
    `photo=${photo} ${width}x${height}`,
    `order=${input.order[0]}>${input.order[1]}`,
    formatWayToken('cpu', input.results.cpu),
    formatWayToken('gpu', input.results.gpu),
    `diff=${diff}`,
  ].join(' | ');
}

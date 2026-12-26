import {
  backendLabel,
  comparisonLine,
  createEmptyRunState,
  diffPixels,
  formatBytesMb,
  formatMs,
  formatResultLineForState,
  formatSeconds,
  median,
  pickOrder,
  reasonText,
  type AdapterProbe,
  type BackendKind,
  type CutoutRunState,
  type CutoutWay,
  type FailureReason,
  type WaySummary,
} from './cutoutSpeedStats.ts';

const MAX_LONG_SIDE = 1600;
const DIFF_SIZE = 512;
const DIFF_THRESHOLD = 24;
const WAY_TIMEOUT_MS = 180_000;
const MARKER_KEY = 'cutout_speed_active_run_v1';
const RUNNER_PATH = '/cutout-speed/runner.html';

interface PreparedPhoto {
  blob: Blob;
  label: string;
  width: number;
  height: number;
  sourceKey: string;
}

interface StoredWayResult {
  summary: WaySummary;
  blob: Blob | null;
}

interface CrashMarker {
  way: CutoutWay;
  stage: string;
}

interface RunnerProgressMessage {
  type: 'progress';
  way: CutoutWay;
  stage: string;
  key?: string;
  current?: number;
  total?: number;
  bytes?: number;
  adapter?: AdapterProbe;
}

interface RunnerOkMessage {
  type: 'result';
  ok: true;
  way: CutoutWay;
  prepMs: number;
  bytes: number;
  firstMs: number;
  runsMs: [number, number, number];
  backend: BackendKind;
  gpuSubmits: number;
  adapter: AdapterProbe;
  blob: Blob;
}

interface RunnerFailMessage {
  type: 'result';
  ok: false;
  way: CutoutWay;
  stage: string;
  reason: FailureReason;
  adapter?: AdapterProbe;
}

interface RunnerReadyMessage {
  type: 'ready';
}

type RunnerMessage =
  | RunnerReadyMessage
  | RunnerProgressMessage
  | RunnerOkMessage
  | RunnerFailMessage;

function getEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element: ${id}`);
  return el as T;
}

const downloadNoticeEl = getEl<HTMLLIElement>('download-notice');
const crashBannerEl = getEl<HTMLElement>('crash-banner');
const crashTextEl = getEl<HTMLSpanElement>('crash-text');
const retryOtherBtn = getEl<HTMLButtonElement>('retry-other-btn');
const sampleButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('.sample-btn'));
const photoInput = getEl<HTMLInputElement>('photo-input');
const photoMetaEl = getEl<HTMLParagraphElement>('photo-meta');
const runBtn = getEl<HTMLButtonElement>('run-btn');
const progressBoxEl = getEl<HTMLElement>('progress-box');
const progressTextEl = getEl<HTMLParagraphElement>('progress-text');
const stopBtn = getEl<HTMLButtonElement>('stop-btn');
const errorBoxEl = getEl<HTMLElement>('error-box');
const resultSectionEl = getEl<HTMLElement>('result-section');
const ratioLineEl = getEl<HTMLParagraphElement>('ratio-line');
const orderLineEl = getEl<HTMLParagraphElement>('order-line');
const resultTbodyEl = getEl<HTMLTableSectionElement>('result-tbody');
const webgpuNoteEl = getEl<HTMLParagraphElement>('webgpu-note');
const previewsWrapEl = getEl<HTMLElement>('previews-wrap');
const cpuImgEl = getEl<HTMLImageElement>('cpu-img');
const gpuImgEl = getEl<HTMLImageElement>('gpu-img');
const diffFigureEl = getEl<HTMLElement>('diff-figure');
const diffCanvasEl = getEl<HTMLCanvasElement>('diff-canvas');
const diffCaptionEl = getEl<HTMLElement>('diff-caption');
const copyBtn = getEl<HTMLButtonElement>('copy-btn');
const copyStatusEl = getEl<HTMLParagraphElement>('copy-status');
const copyFallbackEl = getEl<HTMLInputElement>('copy-fallback');

let runCounter = 0;
let isRunning = false;
let stopRequested = false;
let activeCancel: (() => void) | null = null;
let selectedSource:
  | { kind: 'sample'; url: string; label: string }
  | { kind: 'file'; file: File } = {
  kind: 'sample',
  url: '/seed/beige-trench.jpg',
  label: '베이지 트렌치',
};
let preparedPhoto: PreparedPhoto | null = null;
let lastOrder: [CutoutWay, CutoutWay] = ['cpu', 'gpu'];
let runState: CutoutRunState = createEmptyRunState();
let realDownloadBytes = 0;
let wayResults: Partial<Record<CutoutWay, StoredWayResult>> = {};
let activeUrls: Partial<Record<CutoutWay, string>> = {};

function wayLabel(way: CutoutWay): string {
  return way === 'gpu' ? 'WebGPU' : 'CPU';
}

function stageLabel(stage: string): string {
  switch (stage) {
    case 'probe':
      return '장치 확인 중';
    case 'preload':
      return '모델과 파일 받는 중';
    case 'first':
      return '첫 실행 중';
    case 'warmup':
      return '예열 실행 중';
    case 'run-1':
      return '측정 1/3 중';
    case 'run-2':
      return '측정 2/3 중';
    case 'run-3':
      return '측정 3/3 중';
    default:
      return '준비 중';
  }
}

function formatLocalTimestamp(date: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function writeCrashMarker(way: CutoutWay, stage: string): void {
  try {
    const payload: CrashMarker = { way, stage };
    window.sessionStorage.setItem(MARKER_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage errors in restricted browsing modes.
  }
}

function readCrashMarker(): CrashMarker | null {
  try {
    const raw = window.sessionStorage.getItem(MARKER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CrashMarker>;
    if (parsed && (parsed.way === 'cpu' || parsed.way === 'gpu')) {
      return {
        way: parsed.way,
        stage: typeof parsed.stage === 'string' ? parsed.stage : 'unknown',
      };
    }
    return null;
  } catch {
    return null;
  }
}

function clearCrashMarker(): void {
  try {
    window.sessionStorage.removeItem(MARKER_KEY);
  } catch {
    // Ignore storage errors in restricted browsing modes.
  }
}

function revokePreviewUrl(way: CutoutWay): void {
  const url = activeUrls[way];
  if (url) {
    URL.revokeObjectURL(url);
    delete activeUrls[way];
  }
}

async function decodeToCanvas(
  blob: Blob,
  fitMode: 'cap' | 'contain',
  targetSize: number
): Promise<{ canvas: HTMLCanvasElement; width: number; height: number }> {
  const canvas = document.createElement('canvas');
  let drawSource: CanvasImageSource;
  let srcWidth = 0;
  let srcHeight = 0;
  let cleanup = (): void => {};

  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    drawSource = bitmap;
    srcWidth = bitmap.width;
    srcHeight = bitmap.height;
    cleanup = (): void => bitmap.close();
  } else {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('image-decode-failed'));
      img.src = url;
    });
    drawSource = img;
    srcWidth = img.naturalWidth;
    srcHeight = img.naturalHeight;
    cleanup = (): void => URL.revokeObjectURL(url);
  }

  try {
    if (srcWidth <= 0 || srcHeight <= 0) {
      throw new Error('image-empty');
    }
    if (fitMode === 'cap') {
      const longSide = Math.max(srcWidth, srcHeight);
      const scale = longSide > targetSize ? targetSize / longSide : 1;
      const width = Math.max(1, Math.round(srcWidth * scale));
      const height = Math.max(1, Math.round(srcHeight * scale));
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('canvas-unavailable');
      ctx.drawImage(drawSource, 0, 0, width, height);
      return { canvas, width, height };
    }

    canvas.width = targetSize;
    canvas.height = targetSize;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('canvas-unavailable');
    ctx.clearRect(0, 0, targetSize, targetSize);
    const scale = Math.min(targetSize / srcWidth, targetSize / srcHeight);
    const drawWidth = srcWidth * scale;
    const drawHeight = srcHeight * scale;
    const offsetX = (targetSize - drawWidth) / 2;
    const offsetY = (targetSize - drawHeight) / 2;
    ctx.drawImage(drawSource, offsetX, offsetY, drawWidth, drawHeight);
    return { canvas, width: targetSize, height: targetSize };
  } finally {
    cleanup();
  }
}

async function prepareSelectedPhoto(): Promise<PreparedPhoto> {
  const sourceKey =
    selectedSource.kind === 'sample'
      ? `sample:${selectedSource.url}`
      : `file:${selectedSource.file.size}:${selectedSource.file.lastModified}:${selectedSource.file.type}`;

  if (preparedPhoto && preparedPhoto.sourceKey === sourceKey) {
    return preparedPhoto;
  }

  let rawBlob: Blob;
  let label: string;
  if (selectedSource.kind === 'sample') {
    const res = await fetch(selectedSource.url, { cache: 'force-cache' });
    if (!res.ok) throw new Error('sample-load-failed');
    rawBlob = await res.blob();
    label = selectedSource.label;
  } else {
    rawBlob = selectedSource.file;
    label = '내 사진';
  }

  const { canvas, width, height } = await decodeToCanvas(rawBlob, 'cap', MAX_LONG_SIDE);
  try {
    const mime = rawBlob.type === 'image/png' ? 'image/png' : 'image/jpeg';
    const scaledBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (result) => {
          if (result) resolve(result);
          else reject(new Error('canvas-to-blob-failed'));
        },
        mime,
        mime === 'image/jpeg' ? 0.92 : undefined
      );
    });
    preparedPhoto = {
      blob: scaledBlob,
      label,
      width,
      height,
      sourceKey,
    };
    photoMetaEl.textContent = `선택한 사진: ${label} (${width} x ${height}px)`;
    return preparedPhoto;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

function updateSampleSelectionUI(): void {
  for (const btn of sampleButtons) {
    const selected =
      selectedSource.kind === 'sample' && btn.dataset.sampleUrl === selectedSource.url;
    btn.setAttribute('aria-pressed', selected ? 'true' : 'false');
  }
}

function setControlsBusy(busy: boolean): void {
  isRunning = busy;
  runBtn.disabled = busy;
  photoInput.disabled = busy;
  retryOtherBtn.disabled = busy;
  for (const btn of sampleButtons) {
    btn.disabled = busy;
  }
  progressBoxEl.classList.toggle('hidden', !busy);
}

function clearResultsStateAndUI(): void {
  revokePreviewUrl('cpu');
  revokePreviewUrl('gpu');
  wayResults = {};
  runState = createEmptyRunState();
  resultTbodyEl.textContent = '';
  ratioLineEl.textContent = '';
  ratioLineEl.classList.add('hidden');
  orderLineEl.textContent = '';
  webgpuNoteEl.classList.add('hidden');
  cpuImgEl.removeAttribute('src');
  cpuImgEl.classList.add('hidden');
  gpuImgEl.removeAttribute('src');
  gpuImgEl.classList.add('hidden');
  previewsWrapEl.classList.add('hidden');
  const diffCtx = diffCanvasEl.getContext('2d');
  if (diffCtx) {
    diffCtx.clearRect(0, 0, diffCanvasEl.width, diffCanvasEl.height);
  }
  diffCaptionEl.textContent = '';
  diffFigureEl.classList.add('hidden');
  errorBoxEl.textContent = '';
  errorBoxEl.classList.add('hidden');
  copyStatusEl.textContent = '';
  copyFallbackEl.value = '';
  copyFallbackEl.classList.add('hidden');
  resultSectionEl.classList.add('hidden');
}

function showErrors(): void {
  const messages: string[] = [];
  for (const way of runState.order) {
    const res = runState.results[way];
    if (res && !res.ok) {
      messages.push(`${wayLabel(way)}: ${reasonText(res.reason)}`);
    }
  }
  if (messages.length === 0) {
    errorBoxEl.classList.add('hidden');
    errorBoxEl.textContent = '';
    return;
  }
  errorBoxEl.textContent = messages.join(' / ');
  errorBoxEl.classList.remove('hidden');
}

function addCell(row: HTMLTableRowElement, label: string, text: string): void {
  const td = document.createElement('td');
  td.dataset.label = label;
  td.textContent = text;
  row.appendChild(td);
}

async function renderDiffIfReady(): Promise<void> {
  const currentRun = runState;
  const cpuBlob = wayResults.cpu?.blob ?? null;
  const gpuBlob = wayResults.gpu?.blob ?? null;
  if (!cpuBlob || !gpuBlob) {
    currentRun.diffPercent = null;
    diffFigureEl.classList.add('hidden');
    return;
  }

  const [a, b] = await Promise.all([
    decodeToCanvas(cpuBlob, 'contain', DIFF_SIZE),
    decodeToCanvas(gpuBlob, 'contain', DIFF_SIZE),
  ]);
  try {
    if (runState !== currentRun) return;
    const ctxA = a.canvas.getContext('2d', { willReadFrequently: true });
    const ctxB = b.canvas.getContext('2d', { willReadFrequently: true });
    if (!ctxA || !ctxB) return;
    const dataA = ctxA.getImageData(0, 0, DIFF_SIZE, DIFF_SIZE);
    const dataB = ctxB.getImageData(0, 0, DIFF_SIZE, DIFF_SIZE);
    const diff = diffPixels(dataA.data, dataB.data, DIFF_THRESHOLD);
    currentRun.diffPercent = diff.percent;

    diffCanvasEl.width = DIFF_SIZE;
    diffCanvasEl.height = DIFF_SIZE;
    const outCtx = diffCanvasEl.getContext('2d');
    if (outCtx) {
      const clamped = new Uint8ClampedArray(diff.mask.length);
      clamped.set(diff.mask);
      outCtx.putImageData(new ImageData(clamped, DIFF_SIZE, DIFF_SIZE), 0, 0);
    }
    diffCaptionEl.textContent = `다른 픽셀 ${diff.percent.toFixed(2)}%`;
    diffFigureEl.classList.remove('hidden');
  } finally {
    a.canvas.width = 0;
    a.canvas.height = 0;
    b.canvas.width = 0;
    b.canvas.height = 0;
  }
}

function updateDownloadNotice(): void {
  if (realDownloadBytes > 0) {
    downloadNoticeEl.textContent = `처음 받은 크기는 약 ${formatBytesMb(realDownloadBytes)}예요. 와이파이에서 하세요.`;
  } else {
    downloadNoticeEl.textContent = '처음에는 약 100MB를 받아요. 와이파이에서 하세요.';
  }
}

async function renderResults(): Promise<void> {
  const hasAny = Boolean(runState.results.cpu || runState.results.gpu);
  resultSectionEl.classList.toggle('hidden', !hasAny);
  if (!hasAny) return;

  const photoNote = runState.photo
    ? `사진: ${runState.photo.label} (${runState.photo.width} x ${runState.photo.height}px) · `
    : '';
  orderLineEl.textContent = `${photoNote}실행 순서: ${wayLabel(runState.order[0])} → ${wayLabel(runState.order[1])}`;
  resultTbodyEl.textContent = '';

  for (const way of runState.order) {
    const summary = runState.results[way];
    if (!summary) continue;
    const tr = document.createElement('tr');
    addCell(tr, '방식', wayLabel(way));
    if (summary.ok) {
      const med = median(summary.runsMs);
      addCell(tr, '첫 실행', formatMs(summary.firstMs));
      addCell(tr, '그다음 3번의 중간값', formatMs(med));
      addCell(tr, '실제로 쓴 방식', backendLabel(summary.backend));
      addCell(tr, '받은 크기', formatBytesMb(summary.bytes));
      addCell(tr, '받고 준비한 시간', formatSeconds(summary.prepMs));
    } else {
      addCell(tr, '첫 실행', '-');
      addCell(tr, '그다음 3번의 중간값', '-');
      addCell(tr, '실제로 쓴 방식', reasonText(summary.reason));
      addCell(tr, '받은 크기', '-');
      addCell(tr, '받고 준비한 시간', '-');
    }
    resultTbodyEl.appendChild(tr);
  }

  const cpu = runState.results.cpu;
  const gpu = runState.results.gpu;
  const line = comparisonLine(cpu, gpu);
  if (line !== null) {
    ratioLineEl.textContent = line;
    ratioLineEl.classList.remove('hidden');
  } else {
    ratioLineEl.classList.add('hidden');
    ratioLineEl.textContent = '';
  }
  const hasRealWebGpu =
    (cpu?.ok === true && cpu.backend === 'webgpu') ||
    (gpu?.ok === true && gpu.backend === 'webgpu');
  webgpuNoteEl.classList.toggle('hidden', !hasRealWebGpu);

  const hasCpuImg = Boolean(wayResults.cpu?.blob);
  const hasGpuImg = Boolean(wayResults.gpu?.blob);
  previewsWrapEl.classList.toggle('hidden', !hasCpuImg && !hasGpuImg);

  if (wayResults.cpu?.blob) {
    if (!activeUrls.cpu) {
      activeUrls.cpu = URL.createObjectURL(wayResults.cpu.blob);
    }
    cpuImgEl.src = activeUrls.cpu;
    cpuImgEl.classList.remove('hidden');
  } else {
    revokePreviewUrl('cpu');
    cpuImgEl.removeAttribute('src');
    cpuImgEl.classList.add('hidden');
  }

  if (wayResults.gpu?.blob) {
    if (!activeUrls.gpu) {
      activeUrls.gpu = URL.createObjectURL(wayResults.gpu.blob);
    }
    gpuImgEl.src = activeUrls.gpu;
    gpuImgEl.classList.remove('hidden');
  } else {
    revokePreviewUrl('gpu');
    gpuImgEl.removeAttribute('src');
    gpuImgEl.classList.add('hidden');
  }

  updateDownloadNotice();
  showErrors();
  await renderDiffIfReady();
}

function runWayInIframe(way: CutoutWay, image: Blob): Promise<StoredWayResult | null> {
  return new Promise((resolve) => {
    const iframe = document.createElement('iframe');
    iframe.src = RUNNER_PATH;
    iframe.title = `${wayLabel(way)} 배경 지우기 실행기`;
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.position = 'fixed';
    iframe.style.left = '-9999px';
    iframe.style.top = '0';
    iframe.style.width = '1px';
    iframe.style.height = '1px';
    iframe.style.border = '0';
    iframe.style.opacity = '0';
    iframe.style.pointerEvents = 'none';

    let settled = false;
    let currentStage = 'init';
    let timeoutId: number | null = null;

    const cleanup = (): void => {
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
        timeoutId = null;
      }
      window.removeEventListener('message', onMessage);
      activeCancel = null;
      iframe.src = 'about:blank';
      iframe.remove();
    };

    const finish = (result: StoredWayResult | null): void => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const resetTimer = (): void => {
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
      timeoutId = window.setTimeout(() => {
        finish({
          summary: {
            ok: false,
            way,
            stage: currentStage,
            reason: 'timeout',
          },
          blob: null,
        });
      }, WAY_TIMEOUT_MS);
    };

    const onMessage = (event: MessageEvent): void => {
      if (event.origin !== window.location.origin) return;
      if (!iframe.contentWindow || event.source !== iframe.contentWindow) return;
      const data = event.data as RunnerMessage | null;
      if (!data || typeof data !== 'object' || typeof data.type !== 'string') return;

      if (data.type === 'ready') {
        currentStage = 'probe';
        writeCrashMarker(way, currentStage);
        progressTextEl.textContent = `${wayLabel(way)}: 장치 확인 중이에요.`;
        resetTimer();
        iframe.contentWindow.postMessage({ way, image }, window.location.origin);
        return;
      }

      if (data.type === 'progress' && data.way === way) {
        currentStage = data.stage;
        writeCrashMarker(way, currentStage);
        if (typeof data.bytes === 'number' && data.bytes > realDownloadBytes) {
          realDownloadBytes = data.bytes;
          updateDownloadNotice();
        }
        const sizeNote =
          typeof data.bytes === 'number' && data.bytes > 0
            ? ` (${formatBytesMb(data.bytes)})`
            : '';
        progressTextEl.textContent = `${wayLabel(way)}: ${stageLabel(data.stage)}${sizeNote}`;
        resetTimer();
        return;
      }

      if (data.type === 'result' && data.way === way) {
        if (data.ok) {
          if (data.bytes > realDownloadBytes) {
            realDownloadBytes = data.bytes;
          }
          finish({
            summary: {
              ok: true,
              way,
              prepMs: data.prepMs,
              bytes: data.bytes,
              firstMs: data.firstMs,
              runsMs: data.runsMs,
              backend: data.backend,
              gpuSubmits: data.gpuSubmits,
              adapter: data.adapter,
            },
            blob: data.blob,
          });
        } else {
          finish({
            summary: {
              ok: false,
              way,
              stage: data.stage,
              reason: data.reason,
            },
            blob: null,
          });
        }
      }
    };

    activeCancel = (): void => {
      finish(null);
    };

    writeCrashMarker(way, currentStage);
    window.addEventListener('message', onMessage);
    document.body.appendChild(iframe);
    progressTextEl.textContent = `${wayLabel(way)}: 실행기를 여는 중이에요.`;
    resetTimer();
  });
}

async function startRun(waysToRun: readonly CutoutWay[], resetPrevious: boolean): Promise<void> {
  if (isRunning) return;
  stopRequested = false;
  copyStatusEl.textContent = '';
  copyFallbackEl.classList.add('hidden');
  crashBannerEl.classList.add('hidden');

  if (resetPrevious) {
    clearResultsStateAndUI();
  }

  setControlsBusy(true);
  progressTextEl.textContent = '사진을 준비하는 중이에요.';

  try {
    const photo = await prepareSelectedPhoto();
    runState = {
      photo: { label: photo.label, width: photo.width, height: photo.height },
      order: [lastOrder[0], lastOrder[1]],
      results: resetPrevious ? {} : { ...runState.results },
      diffPercent: resetPrevious ? null : runState.diffPercent,
    };
    for (let i = 0; i < waysToRun.length; i += 1) {
      const way = waysToRun[i];
      if (stopRequested) break;
      revokePreviewUrl(way);
      const result = await runWayInIframe(way, photo.blob);
      clearCrashMarker();
      if (stopRequested || result === null) {
        break;
      }
      wayResults[way] = result;
      runState.results[way] = result.summary;
      await renderResults();
      if (!stopRequested && i < waysToRun.length - 1) {
        await new Promise((r) => window.setTimeout(r, 150));
      }
    }
    if (stopRequested) {
      progressTextEl.textContent = '멈췄어요.';
    }
  } catch {
    errorBoxEl.textContent = '사진을 불러오지 못했어요. 다른 사진으로 다시 해 주세요.';
    errorBoxEl.classList.remove('hidden');
  } finally {
    clearCrashMarker();
    setControlsBusy(false);
  }
}

function getBestAdapter(): AdapterProbe {
  const gpuSummary = runState.results.gpu;
  if (gpuSummary?.ok) return gpuSummary.adapter;
  const cpuSummary = runState.results.cpu;
  if (cpuSummary?.ok) return cpuSummary.adapter;
  return { available: false, shaderF16: false, fallback: false, named: false, vendor: '', architecture: '' };
}

async function copyResults(): Promise<void> {
  const line = formatResultLineForState(runState, {
    timestamp: formatLocalTimestamp(new Date()),
    userAgent: navigator.userAgent,
    cores: navigator.hardwareConcurrency || 0,
    crossOriginIsolated: Boolean(window.crossOriginIsolated),
    adapter: getBestAdapter(),
  });

  copyFallbackEl.value = line;
  try {
    if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') {
      throw new Error('clipboard-unavailable');
    }
    await navigator.clipboard.writeText(line);
    copyFallbackEl.classList.add('hidden');
    copyStatusEl.textContent = '결과를 복사했어요.';
  } catch {
    copyFallbackEl.classList.remove('hidden');
    copyFallbackEl.focus();
    copyFallbackEl.select();
    copyStatusEl.textContent = '자동 복사가 막혀 있어요. 아래 칸을 길게 눌러 복사해 주세요.';
  }
}

for (const btn of sampleButtons) {
  btn.addEventListener('click', () => {
    const url = btn.dataset.sampleUrl;
    const label = btn.dataset.sampleLabel || '샘플 사진';
    if (!url) return;
    if (selectedSource.kind === 'sample' && selectedSource.url === url) return;
    selectedSource = { kind: 'sample', url, label };
    preparedPhoto = null;
    clearResultsStateAndUI();
    updateSampleSelectionUI();
    photoMetaEl.textContent = `선택한 사진: ${label} (준비 전)`;
  });
}

photoInput.addEventListener('change', () => {
  const file = photoInput.files?.[0];
  if (!file) return;
  selectedSource = { kind: 'file', file };
  preparedPhoto = null;
  clearResultsStateAndUI();
  updateSampleSelectionUI();
  photoMetaEl.textContent = '선택한 사진: 내 사진 (준비 전)';
});

runBtn.addEventListener('click', () => {
  lastOrder = pickOrder(runCounter);
  runCounter += 1;
  void startRun(lastOrder, true);
});

stopBtn.addEventListener('click', () => {
  stopRequested = true;
  clearCrashMarker();
  if (activeCancel) {
    activeCancel();
  }
});

copyBtn.addEventListener('click', () => {
  void copyResults();
});

window.addEventListener('pagehide', () => {
  revokePreviewUrl('cpu');
  revokePreviewUrl('gpu');
});

const previousCrash = readCrashMarker();
if (previousCrash) {
  clearCrashMarker();
  const crashedWay = previousCrash.way;
  const otherWay: CutoutWay = crashedWay === 'cpu' ? 'gpu' : 'cpu';
  crashTextEl.textContent = `지난번에는 ${wayLabel(crashedWay)} 처리 중에 페이지가 다시 열렸어요. 메모리가 모자랐을 수 있어요.`;
  retryOtherBtn.textContent = `${wayLabel(otherWay)}만 실행하기`;
  retryOtherBtn.addEventListener('click', () => {
    lastOrder = otherWay === 'cpu' ? ['cpu', 'gpu'] : ['gpu', 'cpu'];
    void startRun([otherWay], false);
  });
  crashBannerEl.classList.remove('hidden');
}

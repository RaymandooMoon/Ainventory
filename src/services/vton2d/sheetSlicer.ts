/**
 * vton2d/sheetSlicer.ts — Turnaround sheet (4x2 / 3x2 / 2x2) slicing into per-angle RGBA cutouts.
 * Extracted from the former monolithic src/services/vton2DService.ts, which now re-exports the public API.
 */
import { applyCornerBfsCutoutOnCanvas, ensureTransparentCutout } from '../cutoutService.ts';
import {
  eraseSheetGridDividerLinesInBuffer,
  flipCanvasHorizontallyInPlace,
  scrubCutoutArtifactsOnCanvas,
} from './artifactScrub.ts';
import { normalizeTurnaroundCanvasesToFloorBaseline } from './floorBaseline.ts';
import {
  detectLateralCanvasFacingDirection,
  type LateralFacingDirection,
  planLocalTurnaroundDirectionalRecovery,
} from './lateralFacing.ts';
import {
  detectRowHeadClustersInBuffer,
  detectRowSubjectClustersInBuffer,
  evaluateTurnaroundGridDecisionFromStats,
  type HorizontalSpan,
  measureRowCenterForegroundDensityInBuffer,
  resolveFourColumnCropSpans,
  resolveThreeColumnCropSpans,
  resolveTurnaroundRowSplitYInBuffer,
} from './sheetGrid.ts';
import { isolateSingleSubjectInSlice } from './silhouetteIsolation.ts';
import { TURNAROUND_ANGLES } from './turnaroundAngles.ts';
import type { TurnaroundAngleDeg } from './types.ts';

const LEGACY_SHEET_6_ANGLES: readonly TurnaroundAngleDeg[] = [
  0, 45, 90, 135, 180, 225,
] as const;

/**
 * Crops an AI-generated 4x2 (8 panels: `0°, 45°, 90°, 135°` / `180°, 225°, 270°, 315°`),
 * 3x2 (6 panels), or legacy 2x2 Turnaround Studio Sheet into individual RGBA PNG angle slices.
 * Runs pre-crop sheet divider-line erasing + `isolateSingleSubjectInSlice` + V4 hole-aware
 * `applyCornerBfsCutoutOnCanvas` + `scrubCutoutArtifactsOnCanvas` + post-cutout touching-twin
 * `isolateSingleSubjectInSlice` + gaze-direction normalization + `normalizeTurnaroundCanvasesToFloorBaseline`.
 */
export async function sliceTurnaround2x2Sheet(
  sheetDataUrl: string,
  options?: {
    layout?: string;
    forceFlipAngles?: TurnaroundAngleDeg[];
    hasEquippedBag?: boolean;
    studioKeyHex?: string | null;
    nativeAlpha?: boolean;
    onSliceOrientationMeta?: (
      dirs: Partial<Record<TurnaroundAngleDeg, LateralFacingDirection>>
    ) => void;
  }
): Promise<Record<TurnaroundAngleDeg, string>> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return {
      0: sheetDataUrl,
      45: sheetDataUrl,
      90: sheetDataUrl,
      135: sheetDataUrl,
      180: sheetDataUrl,
      225: sheetDataUrl,
      270: sheetDataUrl,
      315: sheetDataUrl,
    };
  }

  const forceFlipSet = new Set<TurnaroundAngleDeg>(options?.forceFlipAngles || []);

  const rawCropped = await new Promise<Record<TurnaroundAngleDeg, string> | null>((resolve) => {
    const img = new Image();
    if (!sheetDataUrl.startsWith('data:') && !sheetDataUrl.startsWith('blob:')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = async () => {
      let sheetCanvas: HTMLCanvasElement | null = null;
      let mirror225: HTMLCanvasElement | null = null;
      const cutCanvases: Partial<Record<TurnaroundAngleDeg, HTMLCanvasElement>> = {};
      const extraCanvases: HTMLCanvasElement[] = [];
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (w < 32 || h < 32) {
          resolve(null);
          return;
        }

        // Draw sheet onto a working canvas and erase any model-drawn grid divider lines BEFORE clustering/cropping
        sheetCanvas = document.createElement('canvas');
        sheetCanvas.width = w;
        sheetCanvas.height = h;
        extraCanvases.push(sheetCanvas);
        const sheetCtx = sheetCanvas.getContext('2d', { willReadFrequently: true });
        let fullSheetRgba: Uint8ClampedArray | null = null;
        if (sheetCtx) {
          sheetCtx.drawImage(img, 0, 0);
          if (w >= 64 && h >= 64) {
            try {
              const sheetImgData = sheetCtx.getImageData(0, 0, w, h);
              if (w >= 256 && h >= 256) {
                eraseSheetGridDividerLinesInBuffer(sheetImgData.data, w, h, {
                  layout: options?.layout,
                });
                sheetCtx.putImageData(sheetImgData, 0, 0);
              }
              fullSheetRgba = sheetImgData.data;
            } catch {
              // Ignore cross-origin read errors if any
            }
          }
        }

        const isExplicit4x2 = options?.layout === 'turnaround_4x2' && w >= 256 && h >= 256;
        const isExplicit2x2 = options?.layout === 'turnaround_2x2' || w < 256 || h < 256;
        const isHorizontal1x6Strip = !isExplicit4x2 && !isExplicit2x2 && w / h >= 3.15;
        const isHorizontal1x4Strip = !isExplicit4x2 && !isHorizontal1x6Strip && w / h >= 2.15;

        let topClusters: HorizontalSpan[] = [];
        let botClusters: HorizontalSpan[] = [];
        let topHeadClusters: HorizontalSpan[] = [];
        let botHeadClusters: HorizontalSpan[] = [];
        let topCenterDensity = 0;
        let botCenterDensity = 0;
        let splitY = Math.floor(h / 2);

        if (fullSheetRgba) {
          splitY = resolveTurnaroundRowSplitYInBuffer(fullSheetRgba, w, h);
          if (!isExplicit2x2 && !isHorizontal1x6Strip && !isHorizontal1x4Strip) {
            const splitOffset = splitY * w * 4;
            const botH = h - splitY;
            const topData = fullSheetRgba.subarray(0, splitOffset);
            const botData = fullSheetRgba.subarray(splitOffset, h * w * 4);
            topClusters = detectRowSubjectClustersInBuffer(topData, w, splitY);
            botClusters = detectRowSubjectClustersInBuffer(botData, w, botH);
            topHeadClusters = detectRowHeadClustersInBuffer(topData, w, splitY);
            botHeadClusters = detectRowHeadClustersInBuffer(botData, w, botH);
            topCenterDensity = measureRowCenterForegroundDensityInBuffer(topData, w, splitY);
            botCenterDensity = measureRowCenterForegroundDensityInBuffer(botData, w, botH);
          }
        }

        const use4x2Grid =
          isExplicit4x2 ||
          (!isExplicit2x2 &&
            !isHorizontal1x6Strip &&
            !isHorizontal1x4Strip &&
            options?.layout !== 'turnaround_3x2' &&
            (topClusters.length === 4 ||
              botClusters.length === 4 ||
              topHeadClusters.length === 4 ||
              botHeadClusters.length === 4));

        const use3x2Grid =
          !use4x2Grid &&
          evaluateTurnaroundGridDecisionFromStats({
            w,
            h,
            layout: options?.layout,
            topClusters,
            botClusters,
            topHeadClusters,
            botHeadClusters,
            topCenterDensity,
            botCenterDensity,
          });

        let panels: Array<{
          angle: TurnaroundAngleDeg;
          sx: number;
          sy: number;
          cw: number;
          ch: number;
        }>;

        if (isHorizontal1x6Strip) {
          const colW = Math.floor(w / 6);
          const trimX = Math.max(1, Math.round(colW * 0.015));
          const trimY = Math.max(1, Math.round(h * 0.012));
          const cw = Math.max(16, colW - trimX * 2);
          const ch = Math.max(16, h - trimY * 2);
          panels = LEGACY_SHEET_6_ANGLES.map((angle, idx) => ({
            angle,
            sx: colW * idx + trimX,
            sy: trimY,
            cw,
            ch,
          }));
        } else if (use4x2Grid) {
          const trimTop = Math.max(1, Math.round(splitY * 0.012));
          const botTotalH = h - splitY;
          const trimBot = Math.max(1, Math.round(botTotalH * 0.012));
          const topCh = Math.max(16, splitY - trimTop * 2);
          const botCh = Math.max(16, botTotalH - trimBot * 2);
          const topSpans = resolveFourColumnCropSpans(topClusters, topHeadClusters, w);
          const botSpans = resolveFourColumnCropSpans(botClusters, botHeadClusters, w);
          const topAngles: [
            TurnaroundAngleDeg,
            TurnaroundAngleDeg,
            TurnaroundAngleDeg,
            TurnaroundAngleDeg,
          ] = [0, 45, 90, 135];
          const botAngles: [
            TurnaroundAngleDeg,
            TurnaroundAngleDeg,
            TurnaroundAngleDeg,
            TurnaroundAngleDeg,
          ] = [180, 225, 270, 315];
          panels = [
            ...topAngles.map((angle, i) => ({
              angle,
              sx: topSpans[i].x0,
              sy: trimTop,
              cw: Math.max(16, topSpans[i].x1 - topSpans[i].x0),
              ch: topCh,
            })),
            ...botAngles.map((angle, i) => ({
              angle,
              sx: botSpans[i].x0,
              sy: splitY + trimBot,
              cw: Math.max(16, botSpans[i].x1 - botSpans[i].x0),
              ch: botCh,
            })),
          ];
        } else if (use3x2Grid) {
          const trimTop = Math.max(1, Math.round(splitY * 0.012));
          const botTotalH = h - splitY;
          const trimBot = Math.max(1, Math.round(botTotalH * 0.012));
          const topCh = Math.max(16, splitY - trimTop * 2);
          const botCh = Math.max(16, botTotalH - trimBot * 2);
          const topSpans = resolveThreeColumnCropSpans(topClusters, topHeadClusters, w);
          const botSpans = resolveThreeColumnCropSpans(botClusters, botHeadClusters, w);
          const topAngles: [TurnaroundAngleDeg, TurnaroundAngleDeg, TurnaroundAngleDeg] = [
            0, 45, 90,
          ];
          const botAngles: [TurnaroundAngleDeg, TurnaroundAngleDeg, TurnaroundAngleDeg] = [
            135, 180, 225,
          ];
          panels = [
            ...topAngles.map((angle, i) => ({
              angle,
              sx: topSpans[i].x0,
              sy: trimTop,
              cw: Math.max(16, topSpans[i].x1 - topSpans[i].x0),
              ch: topCh,
            })),
            ...botAngles.map((angle, i) => ({
              angle,
              sx: botSpans[i].x0,
              sy: splitY + trimBot,
              cw: Math.max(16, botSpans[i].x1 - botSpans[i].x0),
              ch: botCh,
            })),
          ];
        } else if (isHorizontal1x4Strip) {
          const colW = Math.floor(w / 4);
          const trimX = Math.max(1, Math.round(colW * 0.015));
          const trimY = Math.max(1, Math.round(h * 0.012));
          const cw = Math.max(16, colW - trimX * 2);
          const ch = Math.max(16, h - trimY * 2);
          panels = [
            { angle: 0, sx: trimX, sy: trimY, cw, ch },
            { angle: 45, sx: colW + trimX, sy: trimY, cw, ch },
            { angle: 90, sx: colW * 2 + trimX, sy: trimY, cw, ch },
            { angle: 180, sx: colW * 3 + trimX, sy: trimY, cw, ch },
          ];
        } else {
          const halfW = Math.floor(w / 2);
          const trimX = Math.max(2, Math.round(halfW * 0.016));
          const trimTop = Math.max(1, Math.round(splitY * 0.012));
          const botTotalH = h - splitY;
          const trimBot = Math.max(1, Math.round(botTotalH * 0.012));
          const cw = Math.max(16, halfW - trimX * 2);
          const topCh = Math.max(16, splitY - trimTop * 2);
          const botCh = Math.max(16, botTotalH - trimBot * 2);
          panels = [
            { angle: 0, sx: trimX, sy: trimTop, cw, ch: topCh },
            { angle: 45, sx: halfW + trimX, sy: trimTop, cw, ch: topCh },
            { angle: 90, sx: trimX, sy: splitY + trimBot, cw, ch: botCh },
            { angle: 180, sx: halfW + trimX, sy: splitY + trimBot, cw, ch: botCh },
          ];
        }

        const out = {} as Record<TurnaroundAngleDeg, string>;
        const cropSource: CanvasImageSource = sheetCtx ? sheetCanvas : img;

        for (let panelIdx = 0; panelIdx < panels.length; panelIdx += 1) {
          const p = panels[panelIdx];
          if (panelIdx > 0 && panelIdx % 2 === 0) {
            await new Promise<void>((r) => setTimeout(r, 0));
          }
          const cropCanvas = document.createElement('canvas');
          cropCanvas.width = p.cw;
          cropCanvas.height = p.ch;
          const ctx = cropCanvas.getContext('2d', { willReadFrequently: true });
          if (!ctx) {
            cropCanvas.width = 0;
            cropCanvas.height = 0;
            out[p.angle] = sheetDataUrl;
            continue;
          }
          extraCanvases.push(cropCanvas);
          ctx.clearRect(0, 0, p.cw, p.ch);
          ctx.drawImage(cropSource, p.sx, p.sy, p.cw, p.ch, 0, 0, p.cw, p.ch);
          const preCutIsolated = isolateSingleSubjectInSlice(cropCanvas);
          if (preCutIsolated !== cropCanvas) {
            extraCanvases.push(preCutIsolated);
          }
          applyCornerBfsCutoutOnCanvas(
            preCutIsolated,
            options?.nativeAlpha
              ? { nativeAlpha: true }
              : options?.studioKeyHex
                ? { studioKeyHex: options.studioKeyHex }
                : undefined
          );
          scrubCutoutArtifactsOnCanvas(preCutIsolated);
          const finalCanvas = isolateSingleSubjectInSlice(preCutIsolated);
          if (finalCanvas !== preCutIsolated) {
            extraCanvases.push(finalCanvas);
          }

          // Respect explicit forceFlipAngles; automatic directional reconciliation runs right below
          // once all 8 slices are cut so mirrored pairs can swap or mirror cleanly at $0 cost.
          if (forceFlipSet.has(p.angle)) {
            flipCanvasHorizontallyInPlace(finalCanvas);
          }

          cutCanvases[p.angle] = finalCanvas;
        }

        // Local $0 directional safety net across all lateral pairs ([45,315], [90,270], [135,225]):
        // 1) Handedness-safe whole-slice swap when a mirrored pair landed in each other's cells.
        // 2) For bag-free outfits, $0 horizontal mirror recovery when one side was duplicated or inverted.
        const preRecoveryDirs: Partial<Record<TurnaroundAngleDeg, LateralFacingDirection>> = {};
        for (const angle of TURNAROUND_ANGLES) {
          const c = cutCanvases[angle];
          if (c && angle !== 0 && angle !== 180) {
            preRecoveryDirs[angle] = detectLateralCanvasFacingDirection(c);
          }
        }
        const recoveryPlan = planLocalTurnaroundDirectionalRecovery(preRecoveryDirs, {
          hasEquippedBag: Boolean(options?.hasEquippedBag),
        });
        for (const [rightAngle, leftAngle] of recoveryPlan.swaps) {
          const tmp = cutCanvases[rightAngle];
          cutCanvases[rightAngle] = cutCanvases[leftAngle];
          cutCanvases[leftAngle] = tmp;
        }
        for (const { targetAngle, sourceAngle } of recoveryPlan.mirrorCopies) {
          const srcCanvas = cutCanvases[sourceAngle];
          if (!srcCanvas) continue;
          const mirrored = document.createElement('canvas');
          mirrored.width = srcCanvas.width;
          mirrored.height = srcCanvas.height;
          const mCtx = mirrored.getContext('2d', { willReadFrequently: true });
          if (mCtx) {
            mCtx.translate(mirrored.width, 0);
            mCtx.scale(-1, 1);
            mCtx.drawImage(srcCanvas, 0, 0);
            const prevTarget = cutCanvases[targetAngle];
            if (prevTarget) extraCanvases.push(prevTarget);
            cutCanvases[targetAngle] = mirrored;
          } else {
            mirrored.width = 0;
            mirrored.height = 0;
          }
        }
        for (const flipAngle of recoveryPlan.flipInPlace) {
          const target = cutCanvases[flipAngle];
          if (target) {
            flipCanvasHorizontallyInPlace(target);
          }
        }

        if (typeof options?.onSliceOrientationMeta === 'function') {
          const detectedDirs: Partial<Record<TurnaroundAngleDeg, LateralFacingDirection>> = {};
          for (const angle of TURNAROUND_ANGLES) {
            const c = cutCanvases[angle];
            if (c) {
              detectedDirs[angle] =
                angle === 0 || angle === 180
                  ? 'neutral'
                  : detectLateralCanvasFacingDirection(c);
            }
          }
          options.onSliceOrientationMeta(detectedDirs);
        }

        normalizeTurnaroundCanvasesToFloorBaseline(cutCanvases);

        // Prefer fast lossy-high-quality WebP with alpha (5-8x faster than synchronous PNG encode, ~70% smaller IndexedDB payload)
        let alphaDataUrlMime: 'image/webp' | 'image/png' = 'image/png';
        try {
          const probe = document.createElement('canvas');
          probe.width = 2;
          probe.height = 2;
          if (probe.toDataURL('image/webp', 0.92).startsWith('data:image/webp')) {
            alphaDataUrlMime = 'image/webp';
          }
          probe.width = 0;
          probe.height = 0;
        } catch {
          alphaDataUrlMime = 'image/png';
        }
        const encodeAlphaCanvas = (canvas: HTMLCanvasElement): string =>
          alphaDataUrlMime === 'image/webp'
            ? canvas.toDataURL('image/webp', 0.92)
            : canvas.toDataURL('image/png');

        // If slicing a 4-panel 2x2 sheet (e.g. square fallback), synthesize distinct left-facing 225° from 90°!
        if (!cutCanvases[135] && cutCanvases[90]) {
          out[135] = encodeAlphaCanvas(cutCanvases[90]);
        }
        if (!cutCanvases[225] && cutCanvases[90]) {
          mirror225 = document.createElement('canvas');
          mirror225.width = cutCanvases[90].width;
          mirror225.height = cutCanvases[90].height;
          const mCtx = mirror225.getContext('2d', { willReadFrequently: true });
          if (mCtx) {
            mCtx.translate(mirror225.width, 0);
            mCtx.scale(-1, 1);
            mCtx.drawImage(cutCanvases[90], 0, 0);
            out[225] = encodeAlphaCanvas(mirror225);
          }
          mirror225.width = 0;
          mirror225.height = 0;
          mirror225 = null;
        }

        for (const angle of TURNAROUND_ANGLES) {
          const c = cutCanvases[angle];
          if (c) {
            out[angle] = encodeAlphaCanvas(c);
          }
        }
        if (!out[135]) {
          out[135] = out[90] || out[180] || out[0] || sheetDataUrl;
        }
        if (!out[225]) {
          out[225] = out[180] || out[90] || out[0] || sheetDataUrl;
        }
        // For legacy static 6-panel sheets (which lack true 270°/315° panels), synthesize left-side views
        if (!out[270]) {
          const src90 = cutCanvases[90];
          if (src90) {
            const flip270 = document.createElement('canvas');
            flip270.width = src90.width;
            flip270.height = src90.height;
            const fCtx = flip270.getContext('2d', { willReadFrequently: true });
            if (fCtx) {
              fCtx.translate(flip270.width, 0);
              fCtx.scale(-1, 1);
              fCtx.drawImage(src90, 0, 0);
              out[270] = flip270.toDataURL('image/png');
            }
            flip270.width = 0;
            flip270.height = 0;
          }
          if (!out[270]) out[270] = out[225] || out[90] || out[0] || sheetDataUrl;
        }
        if (!out[315]) {
          const src45 = cutCanvases[45];
          if (src45) {
            const flip315 = document.createElement('canvas');
            flip315.width = src45.width;
            flip315.height = src45.height;
            const fCtx = flip315.getContext('2d', { willReadFrequently: true });
            if (fCtx) {
              fCtx.translate(flip315.width, 0);
              fCtx.scale(-1, 1);
              fCtx.drawImage(src45, 0, 0);
              out[315] = flip315.toDataURL('image/png');
            }
            flip315.width = 0;
            flip315.height = 0;
          }
          if (!out[315]) out[315] = out[45] || out[0] || sheetDataUrl;
        }

        resolve(out);
      } catch {
        resolve(null);
      } finally {
        if (mirror225) {
          mirror225.width = 0;
          mirror225.height = 0;
        }
        for (const angle of TURNAROUND_ANGLES) {
          const c = cutCanvases[angle];
          if (c) {
            c.width = 0;
            c.height = 0;
          }
        }
        for (const extra of extraCanvases) {
          extra.width = 0;
          extra.height = 0;
        }
      }
    };
    img.onerror = () => resolve(null);
    img.src = sheetDataUrl;
  });

  const cutoutOpts = options?.nativeAlpha
    ? { nativeAlpha: true }
    : options?.studioKeyHex
      ? { studioKeyHex: options.studioKeyHex }
      : undefined;
  if (!rawCropped) {
    const fallbackCut = await ensureTransparentCutout(sheetDataUrl, cutoutOpts);
    return {
      0: fallbackCut,
      45: fallbackCut,
      90: fallbackCut,
      135: fallbackCut,
      180: fallbackCut,
      225: fallbackCut,
      270: fallbackCut,
      315: fallbackCut,
    };
  }

  // Every cut canvas above already ran applyCornerBfsCutoutOnCanvas + scrubCutoutArtifactsOnCanvas;
  // only re-run ensureTransparentCutout if any angle fell back to raw sheetDataUrl.
  const uniqueMap = new Map<string, Promise<string>>();
  const verifiedOut = {} as Record<TurnaroundAngleDeg, string>;
  await Promise.all(
    TURNAROUND_ANGLES.map(async (angle) => {
      const src = rawCropped[angle];
      if (
        src &&
        src !== sheetDataUrl &&
        (src.startsWith('data:image/png;base64,') || src.startsWith('data:image/webp;base64,'))
      ) {
        verifiedOut[angle] = src;
        return;
      }
      let job = uniqueMap.get(src);
      if (!job) {
        job = ensureTransparentCutout(src, cutoutOpts);
        uniqueMap.set(src, job);
      }
      verifiedOut[angle] = await job;
    })
  );
  return verifiedOut;
}

/**
 * vton2d/showcaseDemo.ts — Demo showcase VTON slices (bundled sheets, left-handed mirroring and bag compositing).
 * Extracted from the former monolithic src/services/vton2DService.ts, which now re-exports the public API.
 */
import type { GarmentRecord } from '../../contracts/carbonDesignContract.ts';
import { withPublicBaseUrl } from '../../utils/nativeBridge.ts';
import { applyCornerBfsCutoutOnCanvas } from '../cutoutService.ts';
import { getCachedServerHandedness } from '../profileConfigService.ts';
import {
  computeBagAssetPlacementBox,
  type DominantHand,
  inspectPixelSliceQc,
  normalizeHandedness,
} from '../vtonQualityControl.ts';
import { encodeImageUrlToInlineDataUrl, mirrorImageDataUrlHorizontally } from './imagePayload.ts';
import { resolveGarmentCanonicalImageUrl } from './profile.ts';
import { DEFAULT_TURNAROUND_ANGLE, normalizeTurnaroundAngleDeg } from './turnaroundAngles.ts';
import type { TurnaroundAngleDeg, VtonStyleMode } from './types.ts';

export const INITIAL_DEMO_VTON_ENABLED =
  typeof window !== 'undefined' &&
  typeof window.location?.search === 'string' &&
  new URLSearchParams(window.location.search).get('demo_vton') === '1';

export function isDemoVtonShowcaseActive(): boolean {
  if (INITIAL_DEMO_VTON_ENABLED) return true;
  if (typeof window === 'undefined' || typeof window.location?.search !== 'string') {
    return false;
  }
  return new URLSearchParams(window.location.search).get('demo_vton') === '1';
}

export interface ShowcaseDemoVtonOptions {
  handedness?: DominantHand | 'right-handed' | 'left-handed' | string | null;
  hasEquippedBag?: boolean;
  bagGarment?: Partial<GarmentRecord> | null;
}

const showcaseMemorySlices: Partial<Record<string, Record<TurnaroundAngleDeg, string>>> = {};

const showcaseInFlight: Partial<
  Record<string, Promise<Record<TurnaroundAngleDeg, string> | null>>
> = {};

export function resolveShowcaseCacheKey(
  styleMode: VtonStyleMode,
  options?: ShowcaseDemoVtonOptions | null
): { cacheKey: string; mirrorForLeftHanded: boolean } {
  const hand = normalizeHandedness(
    options?.handedness ?? getCachedServerHandedness('right'),
    'right'
  );
  const hasBag = options?.hasEquippedBag !== false;
  const mirrorForLeftHanded = hand === 'left' && hasBag;
  const bagToken = options?.bagGarment
    ? resolveGarmentCanonicalImageUrl(options.bagGarment) ||
      String(options.bagGarment.id || options.bagGarment.name || '').trim()
    : '';
  return {
    cacheKey: mirrorForLeftHanded
      ? bagToken
        ? `${styleMode}::left::${bagToken}`
        : `${styleMode}::left`
      : styleMode,
    mirrorForLeftHanded,
  };
}

async function compositeMirroredBagOnSideSlice(
  sliceDataUrl: string,
  angleDeg: 45 | 90,
  bagGarment?: Partial<GarmentRecord> | null
): Promise<string> {
  if (
    !sliceDataUrl ||
    !bagGarment ||
    typeof document === 'undefined' ||
    typeof Image === 'undefined'
  ) {
    return sliceDataUrl;
  }
  const canonicalBagUrl = resolveGarmentCanonicalImageUrl(bagGarment);
  const bagInlineUrl = await encodeImageUrlToInlineDataUrl(canonicalBagUrl);
  if (!bagInlineUrl) return sliceDataUrl;

  return new Promise<string>((resolve) => {
    const baseImg = new Image();
    baseImg.onload = () => {
      const bagImg = new Image();
      bagImg.onload = () => {
        let canvas: HTMLCanvasElement | null = null;
        let bagCanvas: HTMLCanvasElement | null = null;
        try {
          const w = baseImg.naturalWidth || baseImg.width;
          const h = baseImg.naturalHeight || baseImg.height;
          const bw = bagImg.naturalWidth || bagImg.width;
          const bh = bagImg.naturalHeight || bagImg.height;
          if (!w || !h || !bw || !bh) {
            resolve(sliceDataUrl);
            return;
          }

          canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (!ctx) {
            resolve(sliceDataUrl);
            return;
          }
          ctx.drawImage(baseImg, 0, 0, w, h);
          const baseMetrics = inspectPixelSliceQc(ctx.getImageData(0, 0, w, h).data, w, h);
          if (baseMetrics.fgPixels < 32 || baseMetrics.maxY <= baseMetrics.minY) {
            resolve(sliceDataUrl);
            return;
          }

          // Cut out solid packshot background & horizontally mirror the bag asset
          bagCanvas = document.createElement('canvas');
          bagCanvas.width = bw;
          bagCanvas.height = bh;
          const bagCtx = bagCanvas.getContext('2d', { willReadFrequently: true });
          if (!bagCtx) {
            resolve(sliceDataUrl);
            return;
          }
          bagCtx.save();
          bagCtx.translate(bw, 0);
          bagCtx.scale(-1, 1);
          bagCtx.drawImage(bagImg, 0, 0, bw, bh);
          bagCtx.restore();
          applyCornerBfsCutoutOnCanvas(bagCanvas);

          const figH = Math.max(80, baseMetrics.maxY - baseMetrics.minY);
          const headH = figH / 7.5;
          const cx = baseMetrics.coreCenterXRatio * w;
          const shoulderY = baseMetrics.minY + headH * 1.32;
          const waistY = baseMetrics.minY + headH * 3.15;
          const placement = computeBagAssetPlacementBox({
            angleDeg,
            handedness: 'left',
            cx,
            shoulderY,
            waistY,
            shoulderW: headH * 1.45,
            hipW: headH * 1.25,
            headH,
            widthCompact: 0.92,
          });
          if (placement.visible && placement.bagRect) {
            ctx.drawImage(
              bagCanvas,
              placement.bagRect.x,
              placement.bagRect.y,
              placement.bagRect.width,
              placement.bagRect.height
            );
          }
          resolve(canvas.toDataURL('image/png'));
        } catch {
          resolve(sliceDataUrl);
        } finally {
          if (bagCanvas) {
            bagCanvas.width = 0;
            bagCanvas.height = 0;
          }
          if (canvas) {
            canvas.width = 0;
            canvas.height = 0;
          }
        }
      };
      bagImg.onerror = () => resolve(sliceDataUrl);
      bagImg.src = bagInlineUrl;
    };
    baseImg.onerror = () => resolve(sliceDataUrl);
    baseImg.src = sliceDataUrl;
  });
}

async function buildLeftHandedShowcaseSlices(
  baseSlices: Record<TurnaroundAngleDeg, string>,
  bagGarment?: Partial<GarmentRecord> | null
): Promise<Record<TurnaroundAngleDeg, string>> {
  const [
    mirrored0,
    mirrored180,
    mirroredFrom225For135,
    mirroredFrom135For225,
    side45,
    side90,
    side270,
    side315,
  ] = await Promise.all([
    mirrorImageDataUrlHorizontally(baseSlices[0], 'image/png'),
    mirrorImageDataUrlHorizontally(baseSlices[180], 'image/png'),
    mirrorImageDataUrlHorizontally(baseSlices[225], 'image/png'),
    mirrorImageDataUrlHorizontally(baseSlices[135], 'image/png'),
    compositeMirroredBagOnSideSlice(baseSlices[45], 45, bagGarment),
    compositeMirroredBagOnSideSlice(baseSlices[90], 90, bagGarment),
    mirrorImageDataUrlHorizontally(baseSlices[90], 'image/png'),
    mirrorImageDataUrlHorizontally(baseSlices[45], 'image/png'),
  ]);
  return {
    0: mirrored0,
    45: side45,
    90: side90,
    135: mirroredFrom225For135,
    180: mirrored180,
    225: mirroredFrom135For225,
    270: side270,
    315: side315,
  };
}

export function getShowcaseDemoSheetUrl(rawStyleMode?: string | null): string {
  const token = String(rawStyleMode || '')
    .trim()
    .toLowerCase();
  if (token === 'photorealistic') {
    return withPublicBaseUrl('/seed/vton-showcase-3x2-cyber-female.jpg?mode=photoreal');
  }
  return withPublicBaseUrl('/seed/vton-showcase-3x2-cyber-female.jpg?mode=stylized');
}

export function getShowcaseDemoSliceUrls(): Record<TurnaroundAngleDeg, string> {
  return {
    0: withPublicBaseUrl('/seed/demo-cyber-female-0.webp?v=4'),
    45: withPublicBaseUrl('/seed/demo-cyber-female-45.webp?v=4'),
    90: withPublicBaseUrl('/seed/demo-cyber-female-90.webp?v=4'),
    135: withPublicBaseUrl('/seed/demo-cyber-female-135.webp?v=4'),
    180: withPublicBaseUrl('/seed/demo-cyber-female-180.webp?v=4'),
    225: withPublicBaseUrl('/seed/demo-cyber-female-225.webp?v=4'),
    270: withPublicBaseUrl('/seed/demo-cyber-female-270.webp?v=4'),
    315: withPublicBaseUrl('/seed/demo-cyber-female-315.webp?v=4'),
  };
}

export function peekShowcaseDemoVtonSlice(
  styleMode: VtonStyleMode,
  angleDeg: number,
  options?: ShowcaseDemoVtonOptions | null
): string | null {
  const normalizedStyle: VtonStyleMode =
    String(styleMode || '')
      .trim()
      .toLowerCase() === 'photorealistic'
      ? 'photorealistic'
      : 'stylized_isometric';
  const normalizedAngle = normalizeTurnaroundAngleDeg(angleDeg, DEFAULT_TURNAROUND_ANGLE);
  const { cacheKey, mirrorForLeftHanded } = resolveShowcaseCacheKey(normalizedStyle, options);
  const cached = showcaseMemorySlices[cacheKey]?.[normalizedAngle];
  if (cached) return cached;
  if (!mirrorForLeftHanded) {
    return getShowcaseDemoSliceUrls()[normalizedAngle] || null;
  }
  return null;
}

export async function loadShowcaseDemoVtonSlices(
  rawStyleMode?: string | null,
  options?: ShowcaseDemoVtonOptions | null
): Promise<Record<TurnaroundAngleDeg, string> | null> {
  const styleMode: VtonStyleMode =
    String(rawStyleMode || '')
      .trim()
      .toLowerCase() === 'photorealistic'
      ? 'photorealistic'
      : 'stylized_isometric';
  const { cacheKey, mirrorForLeftHanded } = resolveShowcaseCacheKey(styleMode, options);
  const cachedSlices = showcaseMemorySlices[cacheKey];
  if (cachedSlices) {
    return cachedSlices;
  }
  const inFlightJob = showcaseInFlight[cacheKey];
  if (inFlightJob) {
    return inFlightJob;
  }

  const job = (async (): Promise<Record<TurnaroundAngleDeg, string> | null> => {
    try {
      let baseSlices = showcaseMemorySlices[styleMode];
      if (!baseSlices) {
        const directSlices = getShowcaseDemoSliceUrls();
        if (typeof Image !== 'undefined') {
          await new Promise<void>((resolve) => {
            const preloadFront = new Image();
            preloadFront.onload = () => resolve();
            preloadFront.onerror = () => resolve();
            preloadFront.src = directSlices[0];
          });
        }
        baseSlices = directSlices;
        showcaseMemorySlices[styleMode] = baseSlices;
      }
      if (!mirrorForLeftHanded) {
        return baseSlices;
      }
      const leftSlices = await buildLeftHandedShowcaseSlices(baseSlices, options?.bagGarment);
      showcaseMemorySlices[cacheKey] = leftSlices;
      return leftSlices;
    } catch {
      return null;
    } finally {
      delete showcaseInFlight[cacheKey];
    }
  })();

  showcaseInFlight[cacheKey] = job;
  return job;
}

/**
 * Wave 2 — Separated Furniture Occluders & Unified Isometric Y-Sorting Engine for `ainvtry.com/dev`.
 *
 * Projects calibrated isometric furniture footprints (executive desks, double-sided engineering pods,
 * Grand Boardroom oval conference tables, Espresso bar counters) directly from the Stitch HD stage
 * artwork (`stage-pixel-empty-v2.webp` and `stage-clay-empty-v2.webp`) so characters seated behind
 * desks or walking around furniture are authentically occluded in a single unified back-to-front
 * Y-sorted render pass with zero extra asset bandwidth and pixel-exact lighting alignment.
 */

import type { DevHqSkinMode, OfficeSimCamera } from './devHqTypes.ts';
import { computeStageTransform, stageUVToScreen } from './officeStageAssets.ts';

export interface FurnitureOccluderDef {
  readonly id: string;
  readonly label: string;
  /** Depth sorting key in normalized stage V coordinates (0 = top/north, 1 = bottom/south) */
  readonly sortV: number;
  /** Closed polygon in normalized stage `(u, v)` coordinates covering the furniture's occluding volume */
  readonly polygonUV: ReadonlyArray<readonly [number, number]>;
}

const PIXEL_FURNITURE_OCCLUDERS: readonly FurnitureOccluderDef[] = [
  {
    id: 'pixel-aro-exec-desk',
    label: 'ARO Executive Desk Pod',
    sortV: 0.168,
    polygonUV: [
      [0.244, 0.132],
      [0.312, 0.140],
      [0.320, 0.184],
      [0.278, 0.214],
      [0.236, 0.184],
    ],
  },
  {
    id: 'pixel-boardroom-table',
    label: 'Grand Boardroom Oval Table',
    sortV: 0.215,
    polygonUV: [
      [0.448, 0.216],
      [0.492, 0.160],
      [0.562, 0.128],
      [0.614, 0.146],
      [0.614, 0.184],
      [0.556, 0.244],
      [0.492, 0.282],
      [0.450, 0.264],
    ],
  },
  {
    id: 'pixel-ceo-exec-desk',
    label: 'CEO Mahogany Executive Desk',
    sortV: 0.236,
    polygonUV: [
      [0.120, 0.248],
      [0.178, 0.204],
      [0.204, 0.228],
      [0.202, 0.274],
      [0.146, 0.314],
      [0.120, 0.286],
    ],
  },
  {
    id: 'pixel-aro-audit-island',
    label: 'ARO Audit Center Island Desk',
    sortV: 0.655,
    polygonUV: [
      [0.272, 0.648],
      [0.362, 0.598],
      [0.398, 0.630],
      [0.396, 0.692],
      [0.312, 0.752],
      [0.272, 0.710],
    ],
  },
  {
    id: 'pixel-espresso-counter',
    label: 'Espresso Lounge Front Counter',
    sortV: 0.885,
    polygonUV: [
      [0.478, 0.842],
      [0.556, 0.808],
      [0.618, 0.892],
      [0.614, 0.944],
      [0.568, 0.974],
      [0.478, 0.880],
    ],
  },
];

const CLAY_FURNITURE_OCCLUDERS: readonly FurnitureOccluderDef[] = [
  {
    id: 'clay-exec-pod-ne',
    label: 'CTO / Audit Upper Executive Desk',
    sortV: 0.158,
    polygonUV: [
      [0.476, 0.118],
      [0.520, 0.098],
      [0.556, 0.142],
      [0.552, 0.194],
      [0.512, 0.214],
      [0.474, 0.168],
    ],
  },
  {
    id: 'clay-exec-pod-nw',
    label: 'CEO / ARO Upper Executive Desk',
    sortV: 0.215,
    polygonUV: [
      [0.372, 0.184],
      [0.416, 0.160],
      [0.468, 0.216],
      [0.464, 0.264],
      [0.420, 0.286],
      [0.370, 0.228],
    ],
  },
  {
    id: 'clay-eng-pod-1a',
    label: 'Engineering Island 1 (NE Desk)',
    sortV: 0.348,
    polygonUV: [
      [0.730, 0.320],
      [0.784, 0.288],
      [0.812, 0.326],
      [0.768, 0.366],
      [0.730, 0.346],
    ],
  },
  {
    id: 'clay-eng-pod-1b',
    label: 'Engineering Island 1 (SW Desk)',
    sortV: 0.390,
    polygonUV: [
      [0.684, 0.362],
      [0.734, 0.332],
      [0.764, 0.370],
      [0.716, 0.412],
      [0.684, 0.388],
    ],
  },
  {
    id: 'clay-eng-pod-2a',
    label: 'Engineering Island 2 (NE Desk)',
    sortV: 0.435,
    polygonUV: [
      [0.814, 0.404],
      [0.868, 0.372],
      [0.896, 0.412],
      [0.848, 0.454],
      [0.814, 0.432],
    ],
  },
  {
    id: 'clay-eng-pod-2b',
    label: 'Engineering Island 2 (SW Desk)',
    sortV: 0.478,
    polygonUV: [
      [0.762, 0.448],
      [0.816, 0.416],
      [0.846, 0.456],
      [0.798, 0.498],
      [0.762, 0.474],
    ],
  },
  {
    id: 'clay-boardroom-table',
    label: 'Center Glass Boardroom Oval Table',
    sortV: 0.495,
    polygonUV: [
      [0.456, 0.506],
      [0.494, 0.456],
      [0.546, 0.436],
      [0.576, 0.456],
      [0.568, 0.496],
      [0.516, 0.540],
      [0.464, 0.544],
    ],
  },
  {
    id: 'clay-finance-pod-lower',
    label: 'Lower-Right Finance Desk Pod',
    sortV: 0.635,
    polygonUV: [
      [0.814, 0.608],
      [0.862, 0.586],
      [0.888, 0.632],
      [0.876, 0.678],
      [0.836, 0.676],
      [0.812, 0.640],
    ],
  },
  {
    id: 'clay-espresso-counter',
    label: 'Espresso Bar Front Counter',
    sortV: 0.805,
    polygonUV: [
      [0.550, 0.742],
      [0.584, 0.728],
      [0.682, 0.818],
      [0.680, 0.888],
      [0.654, 0.904],
      [0.550, 0.808],
    ],
  },
];

export function getStageFurnitureOccluders(skin: DevHqSkinMode): readonly FurnitureOccluderDef[] {
  return skin === 'pixel-tycoon' ? PIXEL_FURNITURE_OCCLUDERS : CLAY_FURNITURE_OCCLUDERS;
}

/**
 * Draws a single separated furniture occluder by clipping to its calibrated isometric polygon
 * and re-projecting the exact pixels from the loaded Stitch HD stage image.
 */
export function drawStageFurnitureOccluder(
  ctx: CanvasRenderingContext2D,
  stageImg: HTMLImageElement,
  occluder: FurnitureOccluderDef,
  camera: OfficeSimCamera,
  vpW: number,
  vpH: number,
  isPixel: boolean
): void {
  if (occluder.polygonUV.length < 3) return;
  const tf = computeStageTransform(camera, vpW, vpH);

  ctx.save();
  ctx.beginPath();
  occluder.polygonUV.forEach(([u, v], index) => {
    const pt = stageUVToScreen({ u, v }, camera, vpW, vpH);
    if (index === 0) {
      ctx.moveTo(pt.sx, pt.sy);
    } else {
      ctx.lineTo(pt.sx, pt.sy);
    }
  });
  ctx.closePath();
  ctx.clip();

  ctx.imageSmoothingEnabled = !isPixel;
  ctx.imageSmoothingQuality = isPixel ? 'low' : 'high';
  ctx.drawImage(stageImg, tf.drawX, tf.drawY, tf.drawW, tf.drawH);
  ctx.restore();
}

export interface DepthSortableItem {
  readonly sortV: number;
  /** Tie-breaker when two items share the exact same sortV: 0=monitor, 1=actor, 2=furniture, 3=desk-prop */
  readonly tieBreaker: 0 | 1 | 2 | 3;
}

export function sortUnifiedDepthQueue<T extends DepthSortableItem>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => {
    const dv = a.sortV - b.sortV;
    if (Math.abs(dv) > 0.0001) return dv;
    return a.tieBreaker - b.tieBreaker;
  });
}

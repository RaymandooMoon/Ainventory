/**
 * Pose rigs for 32×48 Mooncrew pixel avatars. Every part draws against the
 * rig, so one look works in all six poses. Feet end on row 44 so the outline
 * and shadow finish at the anchor row 46. Figures are centred on x = 15.5
 * (between columns 15 and 16), so a pixel at x mirrors to 31 - x.
 */
import type { HqAvatarPose } from './avatarCatalog.ts';

export interface PixelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** An arm is a rect whose `hand` end (2px) stays skin when a sleeve covers it. */
export interface PixelArm extends PixelRect {
  hand: 'top' | 'bottom' | 'left' | 'right';
}

export type PixelFace = 'calm' | 'happy' | 'worried';

export interface PixelRig {
  head: { cx: number; cy: number };
  torso: PixelRect;
  arms: readonly PixelArm[];
  legs: readonly PixelRect[];
  shoes: readonly PixelRect[];
  face: PixelFace;
  prop: 'laptop' | null;
}

const r = (x: number, y: number, w: number, h: number): PixelRect => ({ x, y, w, h });
const arm = (x: number, y: number, w: number, h: number, hand: PixelArm['hand']): PixelArm => ({ x, y, w, h, hand });

const STANDING = {
  head: { cx: 15.5, cy: 13 },
  torso: r(10, 23, 12, 11),
  legs: [r(11, 34, 4, 9), r(17, 34, 4, 9)],
  shoes: [r(10, 42, 5, 3), r(17, 42, 5, 3)],
} as const;

export const PIXEL_RIGS: Readonly<Record<HqAvatarPose, PixelRig>> = Object.freeze({
  idle: { ...STANDING, arms: [arm(7, 24, 3, 10, 'bottom'), arm(22, 24, 3, 10, 'bottom')], face: 'calm', prop: null },
  walk: {
    head: { cx: 15.5, cy: 12 },
    torso: r(10, 22, 12, 11),
    arms: [arm(7, 23, 3, 9, 'bottom'), arm(22, 24, 3, 10, 'bottom')],
    legs: [r(10, 33, 4, 9), r(18, 33, 4, 8)],
    shoes: [r(8, 41, 6, 3), r(18, 40, 5, 3)],
    face: 'calm',
    prop: null,
  },
  typing: {
    head: { cx: 15.5, cy: 17 },
    torso: r(10, 27, 12, 10),
    arms: [arm(8, 29, 5, 3, 'right'), arm(19, 29, 5, 3, 'left')],
    legs: [r(11, 37, 4, 5), r(17, 37, 4, 5)],
    shoes: [r(10, 42, 5, 3), r(17, 42, 5, 3)],
    face: 'calm',
    prop: null,
  },
  laptop: { ...STANDING, arms: [arm(8, 25, 3, 8, 'bottom'), arm(21, 25, 3, 8, 'bottom')], face: 'calm', prop: 'laptop' },
  charm_happy: { ...STANDING, arms: [arm(7, 24, 3, 10, 'bottom'), arm(23, 13, 3, 11, 'top')], face: 'happy', prop: null },
  charm_worried: { ...STANDING, arms: [arm(8, 19, 3, 8, 'top'), arm(21, 19, 3, 8, 'top')], face: 'worried', prop: null },
});

/** The 2px skin end of an arm (left for hands pointing left, etc.). */
export function handRect(a: PixelArm): PixelRect {
  if (a.hand === 'top') return r(a.x, a.y, a.w, 2);
  if (a.hand === 'bottom') return r(a.x, a.y + a.h - 2, a.w, 2);
  if (a.hand === 'left') return r(a.x, a.y, 2, a.h);
  return r(a.x + a.w - 2, a.y, 2, a.h);
}

/** The sleeve part of an arm: everything except the hand. */
export function sleeveRect(a: PixelArm): PixelRect {
  if (a.hand === 'top') return r(a.x, a.y + 2, a.w, a.h - 2);
  if (a.hand === 'bottom') return r(a.x, a.y, a.w, a.h - 2);
  if (a.hand === 'left') return r(a.x + 2, a.y, a.w - 2, a.h);
  return r(a.x, a.y, a.w - 2, a.h);
}

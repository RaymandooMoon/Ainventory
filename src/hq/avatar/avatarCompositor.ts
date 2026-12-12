/**
 * Parts-avatar compositor PoC (masterplan D).
 *
 * Every part is drawn on one fixed rig: each pose pins named joints in a
 * 256×384 cell, and each part sprite declares the pixel that must sit on its
 * joint. The draw plan places sprites so those pixels coincide exactly, on
 * integer coordinates, in the order body → outfit → hair → accessory. The
 * renderer is injected (OffscreenCanvas in the browser, fakes in tests) and
 * caches one surface per look and pose.
 *
 * Not covered yet: the real sprites (to be generated against a fixed pose
 * sheet) and the alpha-residue check that runs on them.
 */
import { HQ_AVATAR_LAYERS, HQ_AVATAR_POSES, requireHqAppearance } from './avatarCatalog.ts';
import type { HqAppearance, HqAvatarLayer, HqAvatarPose } from './avatarCatalog.ts';

export const HQ_AVATAR_CELL = Object.freeze({ width: 256, height: 384 });

type Joint = 'root' | 'torso' | 'neck' | 'head';
type Point = Readonly<{ x: number; y: number }>;

const rig = (head: Point, neck: Point, torso: Point, root: Point) => Object.freeze({ head, neck, torso, root });

/** Joint positions per pose, in cell pixels. One rig for every combination. */
export const HQ_AVATAR_RIG: Readonly<Record<HqAvatarPose, Readonly<Record<Joint, Point>>>> = Object.freeze({
  idle: rig({ x: 128, y: 92 }, { x: 128, y: 136 }, { x: 128, y: 196 }, { x: 128, y: 356 }),
  walk: rig({ x: 132, y: 94 }, { x: 131, y: 138 }, { x: 130, y: 198 }, { x: 128, y: 356 }),
  typing: rig({ x: 128, y: 120 }, { x: 128, y: 162 }, { x: 128, y: 218 }, { x: 128, y: 330 }),
  laptop: rig({ x: 126, y: 96 }, { x: 127, y: 140 }, { x: 128, y: 200 }, { x: 128, y: 356 }),
  charm_happy: rig({ x: 128, y: 88 }, { x: 128, y: 134 }, { x: 128, y: 194 }, { x: 128, y: 356 }),
  charm_worried: rig({ x: 124, y: 98 }, { x: 126, y: 140 }, { x: 128, y: 200 }, { x: 128, y: 356 }),
});

/** Sprite frame per layer: size and the anchor pixel that must land on the joint. */
const LAYER_FRAMES: Readonly<Record<HqAvatarLayer, { joint: Joint; width: number; height: number; anchor: Point }>> = Object.freeze({
  body: { joint: 'root', width: 160, height: 300, anchor: { x: 80, y: 290 } },
  outfit: { joint: 'torso', width: 168, height: 200, anchor: { x: 84, y: 70 } },
  hair: { joint: 'head', width: 128, height: 112, anchor: { x: 64, y: 70 } },
  accessory: { joint: 'head', width: 128, height: 112, anchor: { x: 64, y: 70 } },
});

/** Scarves and badges hang from the neck, not the head. */
const ACCESSORY_JOINT: Readonly<Record<string, Joint>> = Object.freeze({ scarf: 'neck', badge: 'neck' });

export interface AvatarDrawStep {
  layer: HqAvatarLayer;
  partId: string;
  src: string;
  joint: Joint;
  x: number;
  y: number;
  width: number;
  height: number;
  anchor: Point;
}

export function avatarPartSrc(layer: HqAvatarLayer, partId: string, pose: HqAvatarPose): string {
  return `/assets/hq/avatar/${layer}/${partId}/${pose}.webp`;
}

export function buildAvatarDrawPlan(input: unknown, pose: HqAvatarPose): AvatarDrawStep[] {
  if (!HQ_AVATAR_POSES.includes(pose)) throw new Error('AVATAR_UNKNOWN_POSE');
  const look = requireHqAppearance(input);
  return HQ_AVATAR_LAYERS.filter((layer) => !(layer === 'accessory' && look.accessory === 'none')).map((layer) => {
    const frame = LAYER_FRAMES[layer];
    const joint = layer === 'accessory' ? (ACCESSORY_JOINT[look.accessory] ?? frame.joint) : frame.joint;
    const target = HQ_AVATAR_RIG[pose][joint];
    return {
      layer,
      partId: look[layer],
      src: avatarPartSrc(layer, look[layer], pose),
      joint,
      x: target.x - frame.anchor.x,
      y: target.y - frame.anchor.y,
      width: frame.width,
      height: frame.height,
      anchor: frame.anchor,
    };
  });
}

export function avatarCacheKey(look: HqAppearance, pose: HqAvatarPose): string {
  return [look.body, look.outfit, look.hair, look.accessory, pose].join('|');
}

interface AvatarSurface<TImage, TResult> {
  drawImage(image: TImage, x: number, y: number, width: number, height: number): void;
  toResult(): TResult;
}

export interface AvatarCompositorDeps<TImage, TResult> {
  loadPart: (src: string) => Promise<TImage>;
  createSurface: (width: number, height: number) => AvatarSurface<TImage, TResult>;
}

export function createAvatarCompositor<TImage, TResult>(deps: AvatarCompositorDeps<TImage, TResult>) {
  const cache = new Map<string, Promise<TResult>>();
  async function render(plan: AvatarDrawStep[]): Promise<TResult> {
    const images = await Promise.all(plan.map((step) => deps.loadPart(step.src)));
    const surface = deps.createSurface(HQ_AVATAR_CELL.width, HQ_AVATAR_CELL.height);
    plan.forEach((step, i) => surface.drawImage(images[i], step.x, step.y, step.width, step.height));
    return surface.toResult();
  }
  return {
    compose(look: HqAppearance, pose: HqAvatarPose): Promise<TResult> {
      const plan = buildAvatarDrawPlan(look, pose);
      const key = avatarCacheKey(requireHqAppearance(look), pose);
      if (!cache.has(key)) cache.set(key, render(plan));
      return cache.get(key)!;
    },
    clear: () => cache.clear(),
  };
}

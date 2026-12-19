/**
 * Composes a Mooncrew pixel avatar (D8 = Stitch mockup 3's parts in mockup 4's
 * layer stack): 0 shadow · 1 body · 2 outfit · 3 hair · 4 accessory · 5 bubble,
 * each opaque layer outlined with 1px ink. Pure: same look + pose → same pixels.
 */
import { outlineLayer, stackLayers } from './pixelCanvas.ts';
import type { PixelLayer } from './pixelCanvas.ts';
import { PIXEL_RIGS } from './pixelRig.ts';
import type { PixelFace } from './pixelRig.ts';
import { bodyLayer, bubbleLayer, propLayer, shadowLayer } from './pixelBody.ts';
import { outfitLayer } from './pixelOutfits.ts';
import { hairLayer } from './pixelHair.ts';
import { accessoryLayer, PIXEL_ACCESSORY_NO_OUTLINE } from './pixelAccessory.ts';
import type { HqAppearance, HqAvatarPose } from './avatarCatalog.ts';
import { normalizeHqPartId } from '../../shared/hqAvatarCatalog.js';

export const DEFAULT_PIXEL_LOOK: Readonly<HqAppearance> = Object.freeze({
  body: 'skin-2',
  outfit: 'hoodie',
  hair: 'bob',
  accessory: 'none',
});

/** A stored look (possibly null or partial) with defaults filled in. */
export function toPixelLook(appearance: Record<string, string> | null | undefined): HqAppearance {
  return {
    body: appearance?.body || DEFAULT_PIXEL_LOOK.body,
    outfit: normalizeHqPartId('outfit', appearance?.outfit || DEFAULT_PIXEL_LOOK.outfit),
    hair: appearance?.hair || DEFAULT_PIXEL_LOOK.hair,
    accessory: appearance?.accessory || DEFAULT_PIXEL_LOOK.accessory,
  };
}

export interface PixelAvatarOptions {
  bubble?: 'alert' | null;
  /** Overrides the pose's face (the charm view's pet and shake reactions). */
  face?: PixelFace | null;
}

/** The named layers in stack order (exposed for the parts sheet and tests). */
export function pixelAvatarLayers(
  look: HqAppearance,
  pose: HqAvatarPose,
  { bubble = null, face = null }: PixelAvatarOptions = {}
): ReadonlyArray<{ name: string; layer: PixelLayer }> {
  const poseRig = PIXEL_RIGS[pose] ?? PIXEL_RIGS.idle;
  const rig = face ? { ...poseRig, face } : poseRig;
  const accessory = accessoryLayer(look.accessory, rig);
  return [
    { name: 'shadow', layer: shadowLayer() },
    { name: 'body', layer: outlineLayer(bodyLayer(look.body, rig)) },
    { name: 'outfit', layer: outlineLayer(outfitLayer(look.outfit, rig)) },
    { name: 'hair', layer: outlineLayer(hairLayer(look.hair, rig)) },
    { name: 'accessory', layer: PIXEL_ACCESSORY_NO_OUTLINE.has(look.accessory) ? accessory : outlineLayer(accessory) },
    { name: 'prop', layer: outlineLayer(propLayer(rig)) },
    { name: 'bubble', layer: outlineLayer(bubbleLayer(bubble)) },
  ];
}

export function composePixelAvatar(look: HqAppearance, pose: HqAvatarPose, options: PixelAvatarOptions = {}): PixelLayer {
  return stackLayers(pixelAvatarLayers(look, pose, options).map((l) => l.layer));
}

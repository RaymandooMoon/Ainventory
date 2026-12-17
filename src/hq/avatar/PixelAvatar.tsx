/**
 * Draws a composed Mooncrew pixel avatar on a 32×48 canvas, scaled up with
 * crisp (nearest-neighbour) pixels. Decorative: the caller labels the figure.
 */
import { useEffect, useMemo, useRef } from 'react';
import { composePixelAvatar, toPixelLook } from './pixelAvatar.ts';
import type { PixelAvatarOptions } from './pixelAvatar.ts';
import { layerToRgba, PIXEL_H, PIXEL_W } from './pixelCanvas.ts';
import type { HqAvatarPose } from './avatarCatalog.ts';

export function PixelAvatar({
  appearance,
  pose,
  bubble = null,
  face = null,
  scale = 4,
  className,
}: {
  appearance: Record<string, string> | null | undefined;
  pose: HqAvatarPose;
  scale?: number;
  className?: string;
} & PixelAvatarOptions) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { body, outfit, hair, accessory } = toPixelLook(appearance);
  const pixels = useMemo(
    () => layerToRgba(composePixelAvatar({ body, outfit, hair, accessory }, pose, { bubble, face })),
    [body, outfit, hair, accessory, pose, bubble, face]
  );

  useEffect(() => {
    const ctx = ref.current?.getContext('2d');
    if (!ctx) return;
    ctx.putImageData(new ImageData(new Uint8ClampedArray(pixels), PIXEL_W, PIXEL_H), 0, 0);
  }, [pixels]);

  return (
    <canvas
      ref={ref}
      className={className ? `hq-pixel-avatar ${className}` : 'hq-pixel-avatar'}
      width={PIXEL_W}
      height={PIXEL_H}
      style={{ width: PIXEL_W * scale, height: PIXEL_H * scale, imageRendering: 'pixelated' }}
      aria-hidden="true"
      data-look={`${body}|${outfit}|${hair}|${accessory}`}
    />
  );
}

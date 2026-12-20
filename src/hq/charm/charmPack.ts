/**
 * Summarizes a validated PixelAvatarPackV1 for the Charm view badges and
 * compact widget previews. Browser-safe and pure; fails closed if validation
 * ever fails instead of reporting unverified metadata.
 */
import type { HqAvatarPose } from '../avatar/avatarCatalog.ts';
import { composePixelAvatar, toPixelLook } from '../avatar/pixelAvatar.ts';
import {
  PIXEL_PACK_VERSION,
  buildPixelAvatarPack,
  validatePixelAvatarPack,
} from '../avatar/pixelAvatarPack.ts';
import {
  readCachedPixelAvatarPack,
  writeCachedPixelAvatarPack,
} from '../avatar/pixelAvatarPackCache.ts';
import { PIXEL_H, PIXEL_W } from '../avatar/pixelCanvas.ts';

export interface CharmPackSummary {
  readonly ok: boolean;
  readonly version: number;
  readonly width: number;
  readonly height: number;
  readonly byteLength: number;
  readonly kbLabel: string;
  readonly dimensionsLabel: string;
  readonly contentKey: string | null;
}

export function buildCharmPackSummary(input: {
  appearance: Record<string, string> | null | undefined;
  pose: HqAvatarPose;
  ownerId: string;
}): CharmPackSummary {
  const dimensionsLabel = `${PIXEL_W}×${PIXEL_H}`;
  try {
    const cleanOwner = String(input.ownerId ?? '').trim();
    const look = toPixelLook(input.appearance);
    const lookKey = `${look.body}|${look.outfit}|${look.hair}|${look.accessory}`;
    if (cleanOwner) {
      const hit = readCachedPixelAvatarPack({ ownerId: cleanOwner, lookKey, pose: input.pose });
      if (hit) {
        return Object.freeze({
          ok: true,
          version: hit.pack.version,
          width: hit.pack.width,
          height: hit.pack.height,
          byteLength: hit.byteLength,
          kbLabel: (hit.byteLength / 1024).toFixed(1),
          dimensionsLabel: `${hit.pack.width}×${hit.pack.height}`,
          contentKey: hit.pack.contentKey,
        });
      }
    }
    const layer = composePixelAvatar(look, input.pose);
    const pack = buildPixelAvatarPack(layer, input.ownerId);
    const check = validatePixelAvatarPack(pack, {
      expectedOwnerId: pack.ownerId,
      expectedContentKey: pack.contentKey,
    });
    if (!check.ok) {
      return Object.freeze({
        ok: false,
        version: PIXEL_PACK_VERSION,
        width: PIXEL_W,
        height: PIXEL_H,
        byteLength: 0,
        kbLabel: '0.0',
        dimensionsLabel,
        contentKey: null,
      });
    }
    writeCachedPixelAvatarPack({ ownerId: pack.ownerId, lookKey, pose: input.pose, pack });
    return Object.freeze({
      ok: true,
      version: pack.version,
      width: pack.width,
      height: pack.height,
      byteLength: check.byteLength,
      kbLabel: (check.byteLength / 1024).toFixed(1),
      dimensionsLabel: `${pack.width}×${pack.height}`,
      contentKey: pack.contentKey,
    });
  } catch {
    return Object.freeze({
      ok: false,
      version: PIXEL_PACK_VERSION,
      width: PIXEL_W,
      height: PIXEL_H,
      byteLength: 0,
      kbLabel: '0.0',
      dimensionsLabel,
      contentKey: null,
    });
  }
}

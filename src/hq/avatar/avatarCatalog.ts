/**
 * Client view of the HQ parts-avatar catalog (masterplan D). The data lives in
 * src/shared/hqAvatarCatalog.js so the server's MCP validation and the client
 * compositor can never disagree; this module adds types and helpers.
 */
import {
  HQ_AVATAR_CATALOG,
  HQ_AVATAR_LAYERS as SHARED_LAYERS,
  HQ_AVATAR_POSES as SHARED_POSES,
  validateHqAppearance,
} from '../../shared/hqAvatarCatalog.js';

export type HqAvatarLayer = 'body' | 'outfit' | 'hair' | 'accessory';
export type HqAvatarPose = 'idle' | 'walk' | 'typing' | 'laptop' | 'charm_happy' | 'charm_worried';
export type HqAppearance = Record<HqAvatarLayer, string>;

export const HQ_AVATAR_LAYERS = SHARED_LAYERS as readonly HqAvatarLayer[];
export const HQ_AVATAR_POSES = SHARED_POSES as readonly HqAvatarPose[];

export function listHqAvatarParts(layer: HqAvatarLayer): readonly string[] {
  return HQ_AVATAR_CATALOG[layer].map((part: { id: string }) => part.id);
}

/** Validated copy of a look, or throws with the shared error code (e.g. APPEARANCE_UNKNOWN_HAIR). */
export function requireHqAppearance(input: unknown): HqAppearance {
  const verdict = validateHqAppearance(input) as { ok: boolean; appearance?: HqAppearance; error?: string };
  if (!verdict.ok || !verdict.appearance) throw new Error(verdict.error || 'APPEARANCE_INVALID');
  return verdict.appearance;
}

/** A uniformly random valid look (used by the alignment PoC and previews). */
export function randomHqAppearance(rand: () => number = Math.random): HqAppearance {
  const pick = (layer: HqAvatarLayer) => {
    const ids = listHqAvatarParts(layer);
    return ids[Math.min(ids.length - 1, Math.floor(rand() * ids.length))];
  };
  return { body: pick('body'), outfit: pick('outfit'), hair: pick('hair'), accessory: pick('accessory') };
}

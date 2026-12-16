import { ANCHOR_GAIT_KEYS } from './execWalk.ts';
import { HQ_CREW_CHARACTERS } from '../../shared/hqCrewCharacters.ts';

/**
 * Crew characters for the executive suite. The three executives (anchor, mirror, forge) have the
 * full sprites-v2 frame set; the other 13 HQ staff figures come from the same 3D clay family with
 * five poses (stand, walk, walk-handsfree, seated, seated-back). White-label tenants such as
 * Mooncrew seat their own AIs as these crew characters instead of the iNVTRY executives.
 */
export const EXEC_SPRITE_KEYS = ['anchor', 'mirror', 'forge'] as const;
export type ExecSpriteKey = (typeof EXEC_SPRITE_KEYS)[number];

export const CREW_SPRITE_KEYS = [
  'aegis', 'bridge', 'canvas', 'conduit', 'gavel', 'ledger', 'prism',
  'pulse', 'runway', 'spark', 'vault', 'voxel', 'weaver',
] as const;
/** Picker entries (same ids as CREW_SPRITE_KEYS, checked by tests) with KR/EN labels. */
export const CREW_CHARACTERS = HQ_CREW_CHARACTERS as ReadonlyArray<{ readonly id: CrewSpriteKey; readonly label: { readonly en: string; readonly ko: string } }>;
export type CrewSpriteKey = (typeof CREW_SPRITE_KEYS)[number];
export type ActorSpriteKey = ExecSpriteKey | CrewSpriteKey;

export const CREW_SPRITE_ROOT = '/assets/dev-hq/sprites/clay';
export const CREW_PORTRAIT_ROOT = '/assets/dev-hq/portraits/clay';
export const CREW_SPRITE_VERSION = 7;
const EXEC_V2_FRAMES = ['walk-0', 'walk-1', 'walk-2', 'walk-3', 'carry', 'type-0', 'type-1', 'type-2'] as const;
const CREW_POSES = ['', '-walk', '-walk-handsfree', '-seated', '-seated-back'] as const;

/** Calibrated seated/standing height ratios; crew figures share the clay proportions. */
const SEATED_SCALE: Record<ExecSpriteKey, number> = { anchor: 0.94, mirror: 0.86, forge: 0.83 };
const CREW_SEATED_SCALE = 0.88;

export function isExecSpriteKey(key: string): key is ExecSpriteKey {
  return (EXEC_SPRITE_KEYS as readonly string[]).includes(key);
}

export function isCrewSpriteKey(key: string): key is CrewSpriteKey {
  return (CREW_SPRITE_KEYS as readonly string[]).includes(key);
}

export function toActorSpriteKey(raw: string): ActorSpriteKey {
  return isExecSpriteKey(raw) || isCrewSpriteKey(raw) ? raw : 'anchor';
}

export function seatedHeightScale(key: string): number {
  return isExecSpriteKey(key) ? SEATED_SCALE[key] : CREW_SEATED_SCALE;
}

/** Image paths a sprite key needs, keyed by the frame name the renderer asks for. */
export function spriteFramePaths(key: ActorSpriteKey, execRoot: string): ReadonlyArray<readonly [string, string]> {
  if (isExecSpriteKey(key)) {
    const base = EXEC_V2_FRAMES.map((f) => [`${key}-${f}`, `${execRoot}/sprites-v2/${key}-${f}.webp`] as const);
    if (key !== 'anchor') return base;
    const gait = ANCHOR_GAIT_KEYS.map((frame) =>
      [frame, `${execRoot}/sprites-v3/${frame.slice(3)}.webp`] as const);
    return [...base, ...gait];
  }
  return CREW_POSES.map((p) => [`${key}${p}`, `${CREW_SPRITE_ROOT}/${key}${p}.webp?v=${CREW_SPRITE_VERSION}`] as const);
}

/**
 * Frame for a crew figure. Desk seats other than the CEO desk face away from the camera, like
 * the executives' sprites-v2 typing frames; boardroom seats face away too.
 */
export function resolveCrewFrame(
  key: CrewSpriteKey,
  pose: { seated: boolean; walking: boolean; deskId: string; stride: number; carrying: boolean; faceFront?: boolean }
): string {
  if (pose.seated) return pose.faceFront || pose.deskId === 'ceo' ? `${key}-seated` : `${key}-seated-back`;
  // The two poses differ in inventory, not in gait phase.
  if (pose.walking && !pose.carrying) return `${key}-walk-handsfree`;
  if (pose.walking) return `${key}-walk`;
  return key;
}

// These four laptop poses were captured facing left. Hands-free poses all face right.
const LEFT_FACING_FRAMES = new Set(['conduit-walk', 'ledger-walk', 'pulse-walk', 'runway-walk']);

export function crewFrameFlip(frame: string, facingLeft: boolean): boolean {
  return facingLeft !== LEFT_FACING_FRAMES.has(frame);
}

/** Stable pick so the same AI always looks the same across reloads and devices. */
export function crewSpriteKeyFor(id: string): CrewSpriteKey {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return CREW_SPRITE_KEYS[(h >>> 0) % CREW_SPRITE_KEYS.length];
}

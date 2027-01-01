import { isActiveClosetGarment } from '../shared/garmentStatus.js';
import { isSampleOrStarterGarment } from '../shared/inventoryRarityEngine.js';
import { STARTER_CAPSULE_NOTE_TAG } from '../shared/onboardingStarterCapsule.js';

/**
 * Counting rules of the "first 40 garments" card.
 *
 * Counts: every item the member put into their own closet and still has, whatever its kind
 * (bags and socks too, like the closet tab's own count) and also while it is in the laundry basket.
 * Does not count: clothes the app put there (starter and sample clothes), sold, donated and archived
 * ones, the wishlist, and clothes of another person in a shared closet. Deleted ones are gone from
 * the list already.
 */
export const FIRST_FORTY_GOAL = 40;
export const FIRST_OUTFIT_GOAL = 10;
const STEP = 10;

export type OutfitKind = 'top' | 'bottom' | 'outer' | 'shoes';

/** A starting mix for the first ten. It is a suggestion: ten of any mix count as ten. */
export const FIRST_OUTFIT_KINDS: readonly { kind: OutfitKind; wanted: number }[] = [
  { kind: 'top', wanted: 3 },
  { kind: 'bottom', wanted: 3 },
  { kind: 'outer', wanted: 2 },
  { kind: 'shoes', wanted: 2 },
];

export interface FirstFortyGarment {
  readonly id?: number | string | null;
  readonly category?: string | null;
  readonly subcategory?: string | null;
  readonly status?: string | null;
  readonly notes?: string | null;
  readonly brand?: string | null;
  readonly image_url?: string | null;
  readonly closet_owner?: string | null;
  readonly owner_user_id?: number | string | null;
  readonly is_wishlist?: boolean | number | null;
}

export interface FirstFortySummary {
  readonly count: number;
  readonly kinds: Readonly<Record<OutfitKind, number>>;
  /** Dresses among `count`. Each is in both the top and the bottom number, once in `count`. */
  readonly dresses: number;
  /** Kinds without a place of their own (bags, hats, socks), part of `count`. */
  readonly others: number;
  /** Clothes the app put into this closet; not in `count`. */
  readonly givenByApp: number;
  /** What an outfit still lacks. An outer layer is never required. */
  readonly missing: readonly OutfitKind[];
}

const SWIMWEAR = new Set(['swimsuit', 'bikini', 'rashguard', 'swim_trunks']);
/** Built-in closets whose clothes all came with the app. */
const BUILT_IN_CLOSETS = new Set(['sample', 'husband', 'wife']);

function isOwned(garment: FirstFortyGarment): boolean {
  return (
    isActiveClosetGarment(garment) &&
    !garment.is_wishlist &&
    String(garment.status || '').trim().toLowerCase() !== 'wishlist'
  );
}

/** The starter note stays even when the member renames the garment or changes its brand. */
export function isGivenByApp(garment: FirstFortyGarment): boolean {
  return (
    String(garment.notes || '').startsWith(STARTER_CAPSULE_NOTE_TAG) || isSampleOrStarterGarment(garment)
  );
}

function kindsOf(garment: FirstFortyGarment): readonly OutfitKind[] {
  switch (garment.category) {
    case 'top':
    case 'bottom':
    case 'outer':
    case 'shoes':
      return [garment.category];
    case 'dress':
      return SWIMWEAR.has(String(garment.subcategory || '')) ? [] : ['top', 'bottom'];
    default:
      return [];
  }
}

export function summarizeFirstForty(
  garments: readonly FirstFortyGarment[],
  memberId: number | string | null | undefined
): FirstFortySummary {
  const kinds: Record<OutfitKind, number> = { top: 0, bottom: 0, outer: 0, shoes: 0 };
  const wearable = new Set<OutfitKind>();
  let count = 0;
  let dresses = 0;
  let others = 0;
  let givenByApp = 0;
  for (const garment of garments) {
    if (!garment || !isOwned(garment)) continue;
    const places = kindsOf(garment);
    places.forEach((kind) => wearable.add(kind));
    if (isGivenByApp(garment)) {
      givenByApp += 1;
      continue;
    }
    const owner = garment.owner_user_id;
    if (owner !== null && owner !== undefined && Number(owner) !== Number(memberId)) continue;
    count += 1;
    places.forEach((kind) => {
      kinds[kind] += 1;
    });
    if (places.length === 2) dresses += 1;
    if (places.length === 0) others += 1;
  }
  const required: readonly OutfitKind[] = ['top', 'bottom', 'shoes'];
  return {
    count,
    kinds,
    dresses,
    others,
    givenByApp,
    missing: required.filter((kind) => !wearable.has(kind)),
  };
}

/** The card is for a signed-in member in their own closet, until they have 40 garments. */
export function isFirstFortyOpen(input: {
  readonly memberId?: number | string | null;
  readonly isSampleAccount: boolean;
  readonly defaultCloset?: string | null;
  readonly activeCloset?: string | null;
  /** False while the closet is loading and after a failed load: an unread closet is not an empty one. */
  readonly closetLoaded: boolean;
  readonly count: number;
}): boolean {
  return (
    Number(input.memberId) > 0 &&
    !input.isSampleAccount &&
    input.closetLoaded &&
    Boolean(input.activeCloset) &&
    input.activeCloset === input.defaultCloset &&
    !BUILT_IN_CLOSETS.has(String(input.activeCloset)) &&
    input.count < FIRST_FORTY_GOAL
  );
}

/** 0 to 9 aim at 10, 10 to 19 at 20, and so on up to 40. */
export function nextFirstFortyGoal(count: number): number {
  return Math.min(FIRST_FORTY_GOAL, (Math.floor(Math.max(0, count) / STEP) + 1) * STEP);
}

let bulkUploadAsked = false;

/** The bulk sheet lives in the closet tab: the card asks for it, and the tab opens it when it shows. */
export function askForBulkUpload(): void {
  bulkUploadAsked = true;
}

export function takeBulkUploadAsk(): boolean {
  const asked = bulkUploadAsked;
  bulkUploadAsked = false;
  return asked;
}

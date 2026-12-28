// Equipped slot resolution (garment lookup + authorization).
// Split out of server/vtonService.js (W3); server/vtonService.js re-exports the public API.

import db from '../db.js';
import { isBagGarmentItem, normalizeHandedness } from '../../src/services/vtonQualityControl.ts';
import { inferBagCarrySpec } from '../../src/shared/garmentTaxonomy.js';
import { SLOT_ALIAS_MAP, VTON_SLOTS, VTON_SLOT_SET } from './constants.js';
import { normalizeHexColor, sanitizeText } from './utils.js';
import { loadGarmentPackshot } from './packshot.js';
import { resolveGarmentNeckline } from './promptParts.js';

function normalizeSlotName(rawSlot) {
  const clean = String(rawSlot || '')
    .trim()
    .toLowerCase();
  if (!clean) return null;
  if (VTON_SLOT_SET.has(clean)) return clean;
  if (SLOT_ALIAS_MAP[clean]) return SLOT_ALIAS_MAP[clean];
  // Handle manifest slot keys such as 'slot_outer', 'outer_coat', 'top_knit', etc.
  for (const canonical of VTON_SLOTS) {
    if (clean.startsWith(`${canonical}_`) || clean.endsWith(`_${canonical}`)) {
      return canonical;
    }
  }
  return null;
}

async function lookupAuthorizedGarmentById(
  garmentId,
  authorizedClosets = [],
  { strict = false, db: dbConn = db } = {}
) {
  const numericId = Number(garmentId);
  if (!Number.isInteger(numericId) || numericId <= 0) return null;
  const validClosets = Array.isArray(authorizedClosets)
    ? [...new Set(authorizedClosets.map((c) => String(c || '').trim()).filter(Boolean))]
    : [];
  if (validClosets.length === 0) return null;

  try {
    const placeholders = validClosets.map(() => '?').join(', ');
    return (
      (await dbConn
        .prepare(
          `SELECT id, closet_owner, name, category, subcategory, color_name, color_hex, fabric, formality, brand, image_url, back_image_url, slot_key, fit, texture_feel, fit_note, garment_details_json
           FROM garments
           WHERE id = ? AND closet_owner IN (${placeholders})
           LIMIT 1`
        )
        .get(numericId, ...validClosets)) || null
    );
  } catch (err) {
    if (strict) throw err;
    return null;
  }
}

/**
 * Selects the picture reference from a slot candidate using the resolver's precedence order.
 * @param {any} rawItem
 * @returns {string}
 */
export function resolveVtonCandidateImageRef(rawItem) {
  if (!rawItem || typeof rawItem !== 'object') return '';
  return (
    rawItem.packshotDataUrl ??
    rawItem.dataUrl ??
    rawItem.imageUrl ??
    rawItem.image_url ??
    ''
  );
}

/**
 * Collects the final candidate object per slot using the resolver's exact array/map precedence.
 * When `strict` is true, database lookup errors propagate instead of falling back to null.
 * @param {Record<string, any>} [rawInput]
 * @param {Record<string, any>} [authContext]
 * @param {{ strict?: boolean; db?: any }} [options]
 * @returns {Promise<Map<string, any>>}
 */
export async function collectVtonSlotCandidates(
  rawInput = {},
  authContext = {},
  { strict = false, db: dbConn = db } = {}
) {
  const { authorizedClosets = [] } = authContext;
  const rawCandidateBySlot = new Map();

  const assignCandidate = async (slotHint, entry) => {
    if (entry === null || entry === undefined || entry === false) return;
    let itemObj = null;
    if (typeof entry === 'number' || (typeof entry === 'string' && /^\d+$/.test(entry.trim()))) {
      itemObj = await lookupAuthorizedGarmentById(Number(entry), authorizedClosets, {
        strict,
        db: dbConn,
      });
    } else if (typeof entry === 'object' && !Array.isArray(entry)) {
      itemObj = entry;
    }
    if (!itemObj) return;

    // Enrich from DB if caller passed `{ id }` with partial fields or missing garment_details
    let dbFallback = null;
    if (
      itemObj.id &&
      (!itemObj.name ||
        (!itemObj.image_url && !itemObj.imageUrl && !itemObj.dataUrl) ||
        (!itemObj.garment_details && !itemObj.garment_details_json))
    ) {
      dbFallback = await lookupAuthorizedGarmentById(itemObj.id, authorizedClosets, {
        strict,
        db: dbConn,
      });
    }
    const merged = dbFallback ? { ...dbFallback, ...itemObj } : itemObj;

    const resolvedSlot =
      normalizeSlotName(slotHint) ||
      normalizeSlotName(merged.slot) ||
      normalizeSlotName(merged.slotKey ?? merged.slot_key) ||
      normalizeSlotName(merged.category);

    if (!resolvedSlot) return;
    rawCandidateBySlot.set(resolvedSlot, merged);
  };

  // 1. Array forms (`itemIds`, `items`, `garments`)
  const rawIds = rawInput.itemIds ?? rawInput.item_ids;
  if (Array.isArray(rawIds)) {
    for (const id of rawIds.slice(0, 28)) {
      await assignCandidate(null, id);
    }
  }

  const rawArray = rawInput.garments ?? rawInput.items;
  if (Array.isArray(rawArray)) {
    for (const item of rawArray.slice(0, 28)) {
      await assignCandidate(null, item);
    }
  }

  // 2. Explicit slot maps (`slots`, `equipped`, `equippedSlots`, `outfit`) take highest precedence
  const slotContainers = [
    rawInput.outfit,
    rawInput.equippedSlots,
    rawInput.equipped,
    rawInput.slots,
  ];
  for (const container of slotContainers) {
    if (container && typeof container === 'object' && !Array.isArray(container)) {
      for (const [key, val] of Object.entries(container)) {
        if (val === null) {
          const norm = normalizeSlotName(key);
          if (norm) rawCandidateBySlot.delete(norm);
        } else {
          await assignCandidate(key, val);
        }
      }
    }
  }

  return rawCandidateBySlot;
}

/**
 * Resolves equipped VTON slots from flexible payload shapes (`slots`, `equipped`, `garments`, `items`, `itemIds`)
 * and loads security-validated packshot reference images.
 */
export async function resolveEquippedVtonSlots(rawInput = {}, authContext = {}) {
  const {
    authorizedClosets = [],
    isSampleGuest = false,
    isAuthenticated,
    handedness: rawAuthHandedness,
  } = authContext;
  const activeHandedness = normalizeHandedness(rawAuthHandedness, 'right');
  const rawCandidateBySlot = await collectVtonSlotCandidates(rawInput, authContext);

  /** @type {Record<string, object>} */
  const resolvedSlots = {};

  for (const slot of VTON_SLOTS) {
    const rawItem = rawCandidateBySlot.get(slot);
    if (!rawItem) continue;

    const idNum = Number(rawItem.id);
    const id = Number.isInteger(idNum) && idNum > 0 ? idNum : null;
    const name = sanitizeText(rawItem.name ?? rawItem.title, 80, `${slot} item`);
    const category = sanitizeText(rawItem.category, 32, slot).toLowerCase();
    const subcategory = sanitizeText(rawItem.subcategory, 40, category).toLowerCase();
    const colorName = sanitizeText(rawItem.colorName ?? rawItem.color_name, 32, '뉴트럴');
    const colorHex = normalizeHexColor(rawItem.colorHex ?? rawItem.color_hex, '#8E8E93');
    const fabric = sanitizeText(rawItem.fabric, 32, 'cotton').toLowerCase();
    const formality = sanitizeText(rawItem.formality, 24, 'smart').toLowerCase();
    const brand = sanitizeText(rawItem.brand, 48, '');
    const rawImageRef = resolveVtonCandidateImageRef(rawItem);

    const packshot = await loadGarmentPackshot(rawImageRef, {
      authorizedClosets,
      isSampleGuest,
      isAuthenticated,
    });

    const isBag = isBagGarmentItem({ slot, category, subcategory, name });
    const bagSpec = isBag
      ? inferBagCarrySpec({
          category,
          subcategory,
          name,
          has_strap: rawItem.has_strap ?? rawItem.hasStrap,
          bag_carry_style: rawItem.bag_carry_style ?? rawItem.bagCarryStyle,
        })
      : null;
    const bagHasStrap = bagSpec ? Boolean(bagSpec.has_strap) : null;
    const bagCarryStyle = bagSpec ? bagSpec.bag_carry_style : null;
    const bagAssetMirrored = Boolean(
      isBag && activeHandedness === 'left' && bagCarryStyle !== 'backpack'
    );
    const bagCarrySide = activeHandedness === 'left' ? 'right' : 'left';
    const baseDigest = packshot ? packshot.imageDigest : 'none';

    const fit = sanitizeText(rawItem.fit, 32, '');
    const textureFeel = sanitizeText(rawItem.texture_feel ?? rawItem.textureFeel, 32, '');
    const fitNote = sanitizeText(rawItem.fit_note ?? rawItem.fitNote, 180, '');
    let garmentDetails = {};
    const rawDetails = rawItem.garment_details ?? rawItem.garment_details_json;
    let parsedRawDetails = null;
    if (rawDetails && typeof rawDetails === 'object' && !Array.isArray(rawDetails)) {
      parsedRawDetails = rawDetails;
    } else if (typeof rawDetails === 'string' && rawDetails.trim()) {
      try {
        const parsedDetails = JSON.parse(rawDetails);
        if (parsedDetails && typeof parsedDetails === 'object' && !Array.isArray(parsedDetails)) {
          parsedRawDetails = parsedDetails;
        }
      } catch {
        parsedRawDetails = null;
      }
    }
    if (parsedRawDetails) {
      const cleanToken = (v, maxLen = 32) =>
        sanitizeText(v, maxLen, '').replace(/[\r\n\t]+/g, ' ').trim();
      const waistType = cleanToken(parsedRawDetails.waist_type, 24);
      const rise = cleanToken(parsedRawDetails.rise, 24);
      const lengthProfile = cleanToken(parsedRawDetails.length_profile, 24);
      const tuckIn = cleanToken(parsedRawDetails.tuck_in, 16);
      const neckline = cleanToken(parsedRawDetails.neckline, 24);
      const sleeveLength = cleanToken(parsedRawDetails.sleeve_length, 24);
      const coatLength = cleanToken(parsedRawDetails.coat_length, 24);
      const closureType = cleanToken(parsedRawDetails.closure_type, 24);
      const backDetail = cleanToken(parsedRawDetails.back_detail, 80);
      garmentDetails = {
        ...(waistType ? { waist_type: waistType } : {}),
        ...(typeof parsedRawDetails.belt_compatible === 'boolean'
          ? { belt_compatible: parsedRawDetails.belt_compatible }
          : {}),
        ...(rise ? { rise } : {}),
        ...(lengthProfile ? { length_profile: lengthProfile } : {}),
        ...(tuckIn ? { tuck_in: tuckIn } : {}),
        ...(neckline ? { neckline } : {}),
        ...(sleeveLength ? { sleeve_length: sleeveLength } : {}),
        ...(coatLength ? { coat_length: coatLength } : {}),
        ...(closureType ? { closure_type: closureType } : {}),
        ...(backDetail ? { back_detail: backDetail } : {}),
      };
    }
    const resolvedNeckline = resolveGarmentNeckline(
      {
        category,
        subcategory,
        name: `${name} ${sanitizeText(rawItem.name_en ?? rawItem.nameEn, 80, '')}`.trim(),
        fitNote,
        garmentDetails,
      },
      slot
    );
    if (resolvedNeckline && !garmentDetails.neckline) {
      garmentDetails = { ...garmentDetails, neckline: resolvedNeckline };
    }

    resolvedSlots[slot] = {
      slot,
      id,
      name,
      category,
      subcategory,
      colorName,
      colorHex,
      fabric,
      formality,
      brand,
      fit,
      textureFeel,
      fitNote,
      garmentDetails,
      isBag,
      hasStrap: bagHasStrap,
      bagCarryStyle,
      bagAssetMirrored,
      bagCarrySide,
      packshot: packshot
        ? { mimeType: packshot.mimeType, base64Data: packshot.base64Data }
        : null,
      imageDigest: isBag
        ? `${baseDigest}:hand-${activeHandedness}:strap-${bagHasStrap ? 1 : 0}:${bagCarryStyle || 'shoulder'}`
        : baseDigest,
    };
  }

  return resolvedSlots;
}

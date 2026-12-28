/**
 * server/routes/packingListRoutes.js
 * ---------------------------------------------------------------------------
 * Trip packing list CRUD endpoints with zero-LLM-cost A2UI 1.0 packing surfaces.
 *
 * Security Invariants:
 *   - Fail-closed ownership hydration via `ownedGarmentMap` on GET, POST, and PATCH:
 *     client-supplied `image_url` is NEVER trusted or persisted directly; only
 *     owned garments' validated asset paths are emitted.
 *   - Strict climate allowlist (`mild`, `cool`, `cold`, `warm`, `rainy`) blocks
 *     prototype-chain lookups (`constructor`, `__proto__`, `toString`).
 *   - Strict positive integer `:id` validation + write rate limiting (`checkRateLimit`).
 *   - Forbidden prototype keys (`__proto__`, `constructor`, `prototype`) stripped
 *     from item `key` and `category`.
 */

import {
  INVALID_DATE_ERROR_KO,
  isValidIsoCalendarDate,
} from '../../src/shared/calendarDateRules.js';
import { getSeoulTodayIso } from '../../src/shared/garmentLifePolicy.js';
import { buildTravelPackingA2uiSurface } from '../a2uiDecisionBuilder.js';
import {
  buildClosetWriteOptions,
  buildWishlistClosetKey,
  createClosetAccessRevokedError,
  getAuthorizedClosetsForUser,
  isClosetAccessRevokedError,
  isSharedClosetKey,
  isWishlistClosetKey,
  withClosetWrite,
} from '../closetService.js';
import db from '../db.js';
import { buildTripPackingList } from '../engine.js';
import { createIdempotencyMiddleware } from '../idempotencyStore.js';
import { findReadableUploadRow } from '../uploadAccess.js';

const ALLOWED_CLIMATES = new Set(['mild', 'cool', 'cold', 'warm', 'rainy']);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const SAFE_PACKING_IMAGE_RE =
  /^\/(?:uploads|seed|assets)\/[A-Za-z0-9_./-]{1,220}\.(?:jpg|jpeg|png|webp|avif)$/i;
const MAX_PACKING_WRITES_PER_WINDOW = 60;
const MAX_PACKING_ITEMS = 60;
const READABLE_CLOSET_ROLES = new Set(['viewer', 'editor', 'owner']);
const WRITABLE_CLOSET_ROLES = new Set(['editor', 'owner']);

class PackingListMovedError extends Error {
  /** @param {string} nextClosetKey */
  constructor(nextClosetKey) {
    super('PACKING_LIST_MOVED');
    this.name = 'PackingListMovedError';
    this.nextClosetKey = nextClosetKey;
  }
}

function hasControlCharacter(input) {
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function stripControlChars(input) {
  let out = '';
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code > 0x1f && code !== 0x7f) out += input[i];
  }
  return out;
}

function isSafePackingImageUrl(raw) {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 256 || hasControlCharacter(trimmed)) return false;
  if (
    trimmed.includes('..') ||
    trimmed.includes('//') ||
    trimmed.includes('\\') ||
    /%2e/i.test(trimmed) ||
    /%5c/i.test(trimmed) ||
    /%2f/i.test(trimmed)
  ) {
    return false;
  }
  return SAFE_PACKING_IMAGE_RE.test(trimmed);
}

function sanitizeSafeClimate(raw) {
  const normalized = String(raw || 'mild').trim().toLowerCase();
  return ALLOWED_CLIMATES.has(normalized) ? normalized : 'mild';
}

function sanitizeSafeToken(raw, fallback, maxLen = 64) {
  const clean = stripControlChars(String(raw || '')).trim().slice(0, maxLen);
  if (!clean || FORBIDDEN_KEYS.has(clean)) return fallback;
  return clean;
}

function parseIsoDateField(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return isValidIsoCalendarDate(trimmed) ? trimmed : null;
}

/**
 * Garment id named by a stored row's key (`g-123`, `garment_123`), or null.
 *
 * @param {unknown} rawKey
 */
export function extractPackingKeyGarmentId(rawKey) {
  if (typeof rawKey !== 'string') return null;
  const match = rawKey.trim().match(/^(?:g|garment)[-_:](\d+)$/i);
  const id = match ? Number(match[1]) : 0;
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/** Whether the closets given may open this stored `/uploads/` address (cached per path). */
export function canReadPackingUpload(rawUrl, readableUploadClosets, uploadCache, conn = db) {
  const uploadPath = rawUrl.trim().split(/[?#]/)[0];
  if (!uploadCache.has(uploadPath)) {
    uploadCache.set(
      uploadPath,
      readableUploadClosets.length > 0
        ? findReadableUploadRow(conn, readableUploadClosets, uploadPath).then(Boolean)
        : Promise.resolve(false)
    );
  }
  return uploadCache.get(uploadPath);
}

/**
 * Splits stored packing list items into visible and hidden rows using the same
 * readability rule as GET /packing-lists (no hidden item details leave the server).
 *
 * @param {any[]} rawList
 * @param {Pick<Set<number> | Map<number, any>, 'has'>} readableGarmentMap
 * @param {string[]} readableUploadClosets
 * @param {Map<string, Promise<boolean>>} uploadCache
 * @param {any} [conn]
 */
export async function classifyStoredPackingItems(
  rawList,
  readableGarmentMap,
  readableUploadClosets,
  uploadCache,
  conn = db
) {
  if (!Array.isArray(rawList)) return { visibleRaw: [], hiddenRaw: [] };
  const visibleRaw = [];
  const hiddenRaw = [];
  for (const it of rawList) {
    if (!it || typeof it !== 'object' || Array.isArray(it)) continue;
    const hasGarmentRef =
      it.garment_id !== undefined &&
      it.garment_id !== null &&
      String(it.garment_id).trim() !== '';
    if (hasGarmentRef) {
      const gid = Number(it.garment_id);
      if (!Number.isSafeInteger(gid) || gid <= 0 || !readableGarmentMap.has(gid)) {
        hiddenRaw.push(it);
        continue;
      }
    }
    const keyGid = extractPackingKeyGarmentId(it.key);
    if (keyGid !== null && !readableGarmentMap.has(keyGid)) {
      hiddenRaw.push(it);
      continue;
    }
    if (hasGarmentRef) {
      visibleRaw.push(it);
      continue;
    }
    if (typeof it.image_url === 'string' && /^\/uploads\//i.test(it.image_url.trim())) {
      if (!(await canReadPackingUpload(it.image_url, readableUploadClosets, uploadCache, conn))) {
        hiddenRaw.push(it);
        continue;
      }
    }
    visibleRaw.push(it);
  }
  return { visibleRaw, hiddenRaw };
}

/**
 * @param {import('express').Router} router
 * @param {Record<string, any>} deps
 */
export function registerPackingListRoutes(router, deps) {
  const {
    requireStrictUserAuth,
    requirePermission,
    checkRateLimit,
    resolveAuthorizedClosets,
    buildClosetInClause,
    safeParseJsonArray,
    parseGarmentRow,
    canWriteClosetOwner,
  } = deps;

  function enforcePackingWriteRateLimit(req, res) {
    if (typeof checkRateLimit !== 'function') return true;
    const rate = checkRateLimit(
      `packingwrite:${req.user?.id || req.ip || 'local'}`,
      MAX_PACKING_WRITES_PER_WINDOW
    );
    if (!rate.allowed) {
      res.status(429).json({
        error: `패킹 목록 변경 요청이 너무 많습니다. ${rate.retryAfterSec}초 후 다시 시도해 주세요.`,
        code: 'RATE_LIMITED',
        retryAfterSec: rate.retryAfterSec,
      });
      return false;
    }
    return true;
  }

  function parsePositivePackingId(rawId, res) {
    const id = Number(rawId);
    if (!Number.isSafeInteger(id) || id <= 0) {
      res.status(400).json({ error: '올바른 패킹 리스트 ID가 아닙니다.' });
      return null;
    }
    return id;
  }

  /**
   * Normalizes packing items fail-closed against `ownedGarmentMap`:
   *   - Never trusts client-supplied `it.image_url` when `ownedGarmentMap` is provided.
   *   - Strips foreign/deleted `garment_id` values and resolves name/category/image_url
   *     strictly from the authenticated closet's owned garments.
   */
  function normalizePackingItems(rawList, ownedGarmentMap) {
    if (!Array.isArray(rawList)) return [];
    return rawList
      .filter((it) => Boolean(it && typeof it === 'object'))
      .map((it, idx) => {
        const isPacked = Boolean(
          it.packed !== undefined ? it.packed : it.checked !== undefined ? it.checked : false
        );
        const rawGid =
          it.garment_id !== undefined && it.garment_id !== null ? Number(it.garment_id) : null;
        let safeGarmentId = Number.isSafeInteger(rawGid) && rawGid > 0 ? rawGid : null;
        let resolvedName =
          stripControlChars(String(it.name || '')).trim().slice(0, 120) || `Item ${idx + 1}`;
        let resolvedCategory = sanitizeSafeToken(it.category, '', 40) || undefined;
        // Fail-closed: NEVER trust client-supplied image_url (prevents cross-closet /uploads/ injection & DB bloat)
        let resolvedImageUrl = null;

        if (ownedGarmentMap && safeGarmentId !== null) {
          const owned = ownedGarmentMap.get(safeGarmentId);
          if (!owned) {
            safeGarmentId = null;
          } else {
            resolvedName =
              stripControlChars(String(owned.name || resolvedName)).trim().slice(0, 120) ||
              resolvedName;
            resolvedCategory =
              sanitizeSafeToken(owned.category, resolvedCategory || '', 40) || undefined;
            resolvedImageUrl = isSafePackingImageUrl(owned.image_url)
              ? String(owned.image_url).trim()
              : null;
          }
        }

        const safeDay =
          Number.isFinite(Number(it.day)) && Number(it.day) >= 1
            ? Math.min(21, Math.round(Number(it.day)))
            : undefined;
        const safeQty =
          Number.isFinite(Number(it.qty)) && Number(it.qty) >= 1
            ? Math.min(20, Math.round(Number(it.qty)))
            : 1;
        const defaultKey = safeGarmentId ? `g-${safeGarmentId}` : `item-${idx}`;

        return {
          key: sanitizeSafeToken(it.key, defaultKey, 64),
          garment_id: safeGarmentId,
          name: resolvedName,
          ...(resolvedCategory ? { category: resolvedCategory } : {}),
          image_url: resolvedImageUrl,
          ...(safeDay !== undefined ? { day: safeDay } : {}),
          qty: safeQty,
          checked: isPacked,
          packed: isPacked,
        };
      });
  }

  function parsePositiveGarmentId(raw) {
    if (raw === undefined || raw === null || String(raw).trim() === '') return null;
    const num = Number(raw);
    return Number.isSafeInteger(num) && num > 0 ? num : null;
  }

  /**
   * Merges a full-list PATCH against the stored list:
   *   - Existing items keep their stored reference (garment_id/image_url/name/category) untouched.
   *   - New items may reference any garment the member can read via `readableGarmentMap`;
   *     all other garment references collapse to plain names without image_url.
   *   - Stored items hidden from GET and not named by the request are appended unchanged
   *     in their original order so a round-trip from GET never deletes them.
   */
  function mergePatchedPackingItems(
    rawIncomingList,
    rawStoredList,
    readableGarmentMap,
    hiddenStoredItems = []
  ) {
    const storedByKey = new Map();
    if (Array.isArray(rawStoredList)) {
      for (const [idx, stored] of rawStoredList.entries()) {
        if (!stored || typeof stored !== 'object' || Array.isArray(stored)) continue;
        const gid = parsePositiveGarmentId(stored.garment_id);
        const key = sanitizeSafeToken(stored.key, gid ? `g-${gid}` : `item-${idx}`, 64);
        if (key && !storedByKey.has(key)) {
          storedByKey.set(key, stored);
        }
      }
    }
    const hiddenKeys = new Set();
    for (const hidden of hiddenStoredItems) {
      const key = sanitizeSafeToken(hidden?.key, '', 64);
      if (key) hiddenKeys.add(key);
    }
    const matchedStoredItems = new Set();
    let addedCount = 0;

    const merged = rawIncomingList
      .filter((it) => Boolean(it && typeof it === 'object' && !Array.isArray(it)))
      // The key of an item that this member can't see is never matched or replaced: it stays as stored.
      .filter((it) => !hiddenKeys.has(sanitizeSafeToken(it.key, '', 64)))
      .map((it, idx) => {
        const incomingGid = parsePositiveGarmentId(it.garment_id);
        const rawIncomingKey = sanitizeSafeToken(it.key, '', 64);
        const defaultKey = incomingGid ? `g-${incomingGid}` : `item-${idx}`;
        const itemKey = rawIncomingKey || defaultKey;
        // Match unkeyed incoming items only by matching garment_id so a new plain item
        // cannot accidentally adopt a hidden stored item that used a fallback `item-N` key.
        const candidateStored = rawIncomingKey
          ? storedByKey.get(rawIncomingKey)
          : incomingGid !== null
            ? storedByKey.get(`g-${incomingGid}`)
            : undefined;
        const stored =
          candidateStored &&
          !hiddenStoredItems.includes(candidateStored) &&
          (rawIncomingKey || parsePositiveGarmentId(candidateStored.garment_id) === incomingGid)
            ? candidateStored
            : undefined;
        if (!stored || matchedStoredItems.has(stored)) {
          addedCount += 1;
        }
        if (stored) {
          matchedStoredItems.add(stored);
        }
        const hasIncomingGidField = it.garment_id !== undefined;
        const storedGid = stored ? parsePositiveGarmentId(stored.garment_id) : null;
        const storedHasNonNumericGid = Boolean(
          stored &&
            storedGid === null &&
            stored.garment_id !== undefined &&
            stored.garment_id !== null &&
            String(stored.garment_id).trim() !== ''
        );
        const rawIncomingGidEmpty =
          it.garment_id === null || String(it.garment_id ?? '').trim() === '';
        const keepsStoredRef = Boolean(
          stored &&
            (!hasIncomingGidField ||
              it.garment_id === stored.garment_id ||
              (incomingGid !== null && incomingGid === storedGid) ||
              (storedGid === null && !storedHasNonNumericGid && rawIncomingGidEmpty))
        );

        if (keepsStoredRef) {
          const isPacked = Boolean(it.packed ?? it.checked ?? stored.packed ?? stored.checked);
          const safeDay =
            Number.isFinite(Number(it.day)) && Number(it.day) >= 1
              ? Math.min(21, Math.round(Number(it.day)))
              : undefined;
          const safeQty =
            Number.isFinite(Number(it.qty)) && Number(it.qty) >= 1
              ? Math.min(20, Math.round(Number(it.qty)))
              : undefined;
          const storedHasRef =
            storedGid !== null ||
            storedHasNonNumericGid ||
            (typeof stored.image_url === 'string' && stored.image_url.trim() !== '');
          const nextName = storedHasRef
            ? stored.name
            : stripControlChars(String(it.name || stored.name || '')).trim().slice(0, 120) ||
              stored.name ||
              `Item ${idx + 1}`;
          const nextCategory = storedHasRef
            ? stored.category
            : it.category !== undefined
              ? sanitizeSafeToken(it.category, '', 40) || undefined
              : stored.category;
          const next = {
            ...stored,
            key: itemKey,
            name: nextName,
            checked: isPacked,
            packed: isPacked,
            ...(safeDay !== undefined ? { day: safeDay } : {}),
            ...(safeQty !== undefined ? { qty: safeQty } : {}),
          };
          if (nextCategory !== undefined) {
            next.category = nextCategory;
          } else {
            delete next.category;
          }
          return next;
        }

        const [normalized] = normalizePackingItems([it], readableGarmentMap);
        if (!rawIncomingKey && normalized.key === 'item-0' && idx !== 0) {
          normalized.key = `item-${idx}`;
        }
        if (!rawIncomingKey && hiddenKeys.has(normalized.key)) {
          let suffix = idx;
          while (hiddenKeys.has(`item-${suffix}`) || storedByKey.has(`item-${suffix}`)) {
            suffix += 1;
          }
          normalized.key = `item-${suffix}`;
        }
        return normalized;
      });

    for (const hidden of hiddenStoredItems) {
      if (!matchedStoredItems.has(hidden)) {
        merged.push(hidden);
      }
    }
    return {
      items: merged,
      limitExceeded: addedCount > 0 && merged.length > MAX_PACKING_ITEMS,
    };
  }

  /**
   * Replaces single items and leaves every other one as stored, so that two members who swap
   * different clothes keep both changes. A swap is left out when its item is gone (someone was
   * faster), when the member can't read the new clothes, or when these are in the list already.
   */
  function swapStoredPackingItems(rawStoredItems, visibleRaw, swaps, readableGarmentMap) {
    const visibleKeys = normalizePackingItems(visibleRaw, readableGarmentMap).map((item) => item.key);
    const usedKeys = new Set([...visibleKeys, ...rawStoredItems.map((item) => sanitizeSafeToken(item?.key, '', 64))]);
    const usedGarments = new Set(rawStoredItems.map((item) => parsePositiveGarmentId(item?.garment_id)));
    const replacements = new Map();
    for (const swap of swaps.slice(0, MAX_PACKING_ITEMS)) {
      const target = visibleRaw[visibleKeys.indexOf(sanitizeSafeToken(swap?.fromKey, '', 64))];
      const garmentId = parsePositiveGarmentId(swap?.item?.garment_id);
      // A plain item without a stored key is only known by its place, which can differ per member.
      if (!target || (!target.key && !target.garment_id)) continue;
      if (replacements.has(target) || !readableGarmentMap.has(garmentId)) continue;
      const key = `g-${garmentId}`;
      if (usedKeys.has(key) || usedGarments.has(garmentId)) continue;
      usedKeys.add(key);
      usedGarments.add(garmentId);
      const { day, qty, category } = target;
      const [next] = normalizePackingItems([{ key, garment_id: garmentId, day, qty, category }], readableGarmentMap);
      replacements.set(target, next);
    }
    return replacements.size > 0 ? rawStoredItems.map((item) => replacements.get(item) ?? item) : null;
  }

  function isLegacyCoupleClosetAllowed(closetKey, userRole, defaultCloset) {
    return (
      (closetKey === 'husband' || closetKey === 'wife') &&
      (userRole === 'admin' || defaultCloset === 'husband' || defaultCloset === 'wife')
    );
  }

  /**
   * Resolves the list's closet and all other readable closets inside the write transaction,
   * sorts them by `closets.id` ascending (matching the leave path), and takes `FOR SHARE OF cm`
   * on every membership row in that order before any `packing_lists` row lock.
   * Requires write (`editor`+) access on `primaryCloset`; drops other closets whose
   * membership was withdrawn before the lock.
   */
  async function loadLockedReadableClosetKeys(conn, req, primaryCloset) {
    const baseKey = String(primaryCloset || '').trim();
    const user = req.user;
    if (!baseKey || !user) {
      throw createClosetAccessRevokedError();
    }
    const uid = Number(user.id || 0);
    if (!Number.isInteger(uid) || uid <= 0) {
      throw createClosetAccessRevokedError();
    }
    const userRole = String(user.role || 'member').trim();
    const defaultCloset = String(user.defaultCloset || user.default_closet || '').trim();
    const freshAuth = await getAuthorizedClosetsForUser(conn, user, userRole);

    const candidateKeys = Array.from(
      new Set(
        [baseKey, ...(freshAuth?.realClosets || [])]
          .map((k) => String(k || '').trim())
          .filter((key) => key && key !== 'sample' && (!isWishlistClosetKey(key) || key === baseKey))
      )
    );

    const closetByKey = new Map();
    const lookupKeys = candidateKeys.filter((key) => !isWishlistClosetKey(key));
    if (lookupKeys.length > 0) {
      const inSpec = buildClosetInClause(lookupKeys, 'closet_key');
      const closetRows = await conn
        .prepare(
          `SELECT id, closet_key, closet_type, created_by_user_id FROM closets WHERE ${inSpec.clause}`
        )
        .all(...inSpec.params);
      for (const row of closetRows) {
        closetByKey.set(String(row.closet_key || '').trim(), row);
      }
    }

    candidateKeys.sort((a, b) => {
      const idA = closetByKey.has(a) ? Number(closetByKey.get(a).id) : Number.POSITIVE_INFINITY;
      const idB = closetByKey.has(b) ? Number(closetByKey.get(b).id) : Number.POSITIVE_INFINITY;
      if (idA !== idB) return idA - idB;
      return a < b ? -1 : a > b ? 1 : 0;
    });

    const memberLockClause = conn?.dialect === 'postgres' ? ' FOR SHARE OF cm' : '';
    const allowed = [];
    let primaryAllowed = false;

    for (const closetKey of candidateKeys) {
      const isPrimary = closetKey === baseKey;
      if (isWishlistClosetKey(closetKey)) {
        if (isPrimary && closetKey === buildWishlistClosetKey(uid)) {
          primaryAllowed = true;
          allowed.push(closetKey);
          continue;
        }
        if (isPrimary) throw createClosetAccessRevokedError();
        continue;
      }

      const memberRow = await conn
        .prepare(
          `SELECT cm.closet_id, cm.user_id, cm.role, c.closet_type, c.created_by_user_id
           FROM closet_members cm
           JOIN closets c ON c.id = cm.closet_id
           WHERE c.closet_key = ? AND cm.user_id = ?${memberLockClause}`
        )
        .get(closetKey, uid);
      if (memberRow) {
        if (memberRow.closet_type === 'wishlist') {
          if (isPrimary) throw createClosetAccessRevokedError();
          continue;
        }
        const isPersonalOwner =
          memberRow.closet_type === 'personal' &&
          Number(memberRow.created_by_user_id) === uid;
        const roleToken = String(memberRow.role || '').trim().toLowerCase();
        const roleAllowed = isPrimary
          ? WRITABLE_CLOSET_ROLES.has(roleToken)
          : READABLE_CLOSET_ROLES.has(roleToken);
        if (isPersonalOwner || roleAllowed) {
          if (isPrimary) primaryAllowed = true;
          allowed.push(closetKey);
        } else if (isPrimary) {
          throw createClosetAccessRevokedError();
        }
        continue;
      }

      const closetRow = closetByKey.get(closetKey);
      if (closetRow) {
        if (closetRow.closet_type === 'shared' || closetRow.closet_type === 'wishlist') {
          if (isPrimary) throw createClosetAccessRevokedError();
          continue;
        }
        const fallbackAllowed =
          (closetRow.closet_type === 'personal' &&
            Number(closetRow.created_by_user_id) === uid) ||
          isLegacyCoupleClosetAllowed(closetKey, userRole, defaultCloset);
        if (fallbackAllowed) {
          if (isPrimary) primaryAllowed = true;
          allowed.push(closetKey);
        } else if (isPrimary) {
          throw createClosetAccessRevokedError();
        }
        continue;
      }

      const legacyAllowed =
        !isSharedClosetKey(closetKey) &&
        (closetKey === defaultCloset ||
          isLegacyCoupleClosetAllowed(closetKey, userRole, defaultCloset));
      if (legacyAllowed) {
        if (isPrimary) primaryAllowed = true;
        allowed.push(closetKey);
      } else if (isPrimary) {
        throw createClosetAccessRevokedError();
      }
    }

    if (!primaryAllowed) {
      throw createClosetAccessRevokedError();
    }

    return allowed;
  }

  async function loadClosetContextForPacking(closetOwner) {
    const garments = (
      await db.prepare('SELECT * FROM garments WHERE closet_owner = ?').all(closetOwner)
    ).map(parseGarmentRow);
    const ownedMap = new Map(garments.map((g) => [Number(g.id), g]));
    let unwashedGarmentIds = [];
    try {
      const laundryRows = await db
        .prepare('SELECT garment_id FROM laundry_basket_items WHERE closet_owner = ? AND in_basket = 1')
        .all(closetOwner);
      unwashedGarmentIds = laundryRows
        .map((r) => Number(r.garment_id))
        .filter((id) => Number.isSafeInteger(id) && id > 0 && ownedMap.has(id));
    } catch {
      unwashedGarmentIds = [];
    }
    return { garments, ownedMap, unwashedGarmentIds };
  }

  async function loadReadableGarmentAccess(
    req,
    baseClosets,
    conn = db,
    closetAuth = req.userClosetAuth
  ) {
    const readableGarmentClosets = Array.from(
      new Set([...baseClosets, ...(closetAuth?.realClosets || [])])
    );
    const readableUploadClosets = readableGarmentClosets.filter(
      (key) => key && key !== 'sample'
    );
    const garmentInSpec = buildClosetInClause(readableGarmentClosets, 'closet_owner');
    const readableGarmentRows = await conn
      .prepare(`SELECT * FROM garments WHERE ${garmentInSpec.clause}`)
      .all(...garmentInSpec.params);
    const readableGarmentMap = new Map(
      readableGarmentRows.map((g) => [Number(g.id), parseGarmentRow(g)])
    );
    return { readableGarmentMap, readableUploadClosets };
  }

  async function filterReadablePackingItems(
    rawList,
    readableGarmentMap,
    readableUploadClosets,
    uploadCache,
    conn = db
  ) {
    const { visibleRaw, hiddenRaw } = await classifyStoredPackingItems(
      rawList,
      readableGarmentMap,
      readableUploadClosets,
      uploadCache,
      conn
    );
    return {
      items: normalizePackingItems(visibleRaw, readableGarmentMap),
      missingItemCount: hiddenRaw.length,
    };
  }

  function buildPackingListResponse(row, safeClimate, items, missingItemCount, ctx, reqLang) {
    const listObj = {
      id: row.id,
      title: row.title,
      destination: row.destination,
      start_date: row.start_date,
      end_date: row.end_date,
      climate: safeClimate,
      items,
      missing_item_count: missingItemCount,
    };
    return {
      ...listObj,
      a2uiMessages: buildTravelPackingA2uiSurface({
        list: listObj,
        garments: ctx.garments,
        unwashedGarmentIds: ctx.unwashedGarmentIds,
        lang: reqLang,
      }),
    };
  }

  // Trip Packing Lists CRUD (Requirement 7.a)
  router.get('/packing-lists', async (req, res) => {
    const authz = resolveAuthorizedClosets(req, req.query.closet, { mode: 'read' });
    if (!authz.ok) {
      return res.status(authz.status).json({ error: authz.error });
    }
    const inSpec = buildClosetInClause(authz.closets, 'closet_owner');
    const rows = await db
      .prepare(`SELECT * FROM packing_lists WHERE ${inSpec.clause} ORDER BY id DESC LIMIT 30`)
      .all(...inSpec.params);

    const { readableGarmentMap, readableUploadClosets } = await loadReadableGarmentAccess(
      req,
      authz.closets
    );

    const reqLang = String(req.query.lang || 'ko').toLowerCase() === 'en' ? 'en' : 'ko';
    const contextCache = new Map();
    const uploadCache = new Map();

    const lists = [];
    for (const r of rows) {
      const ownerKey = String(r.closet_owner || '');
      if (!contextCache.has(ownerKey)) {
        contextCache.set(ownerKey, await loadClosetContextForPacking(ownerKey));
      }
      const ctx = contextCache.get(ownerKey);
      const { items, missingItemCount } = await filterReadablePackingItems(
        safeParseJsonArray(r.items_json, []),
        readableGarmentMap,
        readableUploadClosets,
        uploadCache
      );
      lists.push(
        buildPackingListResponse(
          r,
          sanitizeSafeClimate(r.climate),
          items,
          missingItemCount,
          ctx,
          reqLang
        )
      );
    }
    res.json({ lists });
  });

  async function checkPackingClosetRead(req, closetKey) {
    const authz = resolveAuthorizedClosets(req, closetKey, { mode: 'read' });
    if (!authz.ok) {
      return { allowed: false, status: authz.status, body: { error: authz.error } };
    }
    try {
      await withClosetWrite(
        db,
        buildClosetWriteOptions(req, closetKey, 'viewer', { skipMembershipCheck: false }),
        () => true
      );
      return { allowed: true };
    } catch (err) {
      if (isClosetAccessRevokedError(err)) {
        return { allowed: false, status: 403, body: { error: err.message, code: err.code } };
      }
      throw err;
    }
  }

  async function checkPackingReplayAccess({ req, body }) {
    const storedCloset =
      typeof body?.list?.closet_owner === 'string' ? body.list.closet_owner.trim() : '';
    const listId = Number(body?.list?.id);
    if (storedCloset) {
      const storedCheck = await checkPackingClosetRead(req, storedCloset);
      if (!storedCheck.allowed) return storedCheck;
    }
    if (!Number.isSafeInteger(listId) || listId <= 0) {
      return {
        allowed: false,
        status: 403,
        body: { error: '다른 사용자의 패킹 리스트에는 접근할 수 없습니다.' },
      };
    }
    const row = await db.prepare('SELECT id, closet_owner FROM packing_lists WHERE id = ?').get(listId);
    if (!row) {
      return {
        allowed: false,
        status: 404,
        body: { error: '패킹 리스트를 찾을 수 없습니다.' },
      };
    }
    const listCloset = String(row.closet_owner || '');
    const liveCheck = await checkPackingClosetRead(req, listCloset);
    if (!liveCheck.allowed) return liveCheck;

    const rawItems = Array.isArray(body?.list?.items) ? body.list.items : [];
    const garmentIds = Array.from(
      new Set(
        rawItems
          .map((it) => Number(it?.garment_id))
          .filter((gid) => Number.isSafeInteger(gid) && gid > 0)
      )
    );
    // Rows may name a piece only by key; its closet is checked too.
    const checkedIds = Array.from(
      new Set([
        ...garmentIds,
        ...rawItems.map((it) => extractPackingKeyGarmentId(it?.key)).filter((gid) => gid !== null),
      ])
    );
    if (checkedIds.length > 0) {
      const placeholders = checkedIds.map(() => '?').join(', ');
      const gRows = await db
        .prepare(`SELECT id, closet_owner FROM garments WHERE id IN (${placeholders})`)
        .all(...checkedIds);
      const foundIds = new Set();
      const extraClosets = new Set();
      for (const g of gRows) {
        foundIds.add(Number(g.id));
        const gOwner = String(g.closet_owner || '');
        if (gOwner && gOwner !== listCloset && gOwner !== storedCloset) {
          extraClosets.add(gOwner);
        }
      }
      if (garmentIds.some((gid) => !foundIds.has(gid))) {
        return {
          allowed: false,
          status: 404,
          body: { error: '아이템을 찾을 수 없습니다.' },
        };
      }
      for (const extraCloset of extraClosets) {
        const gCheck = await checkPackingClosetRead(req, extraCloset);
        if (!gCheck.allowed) return gCheck;
      }
    }
    return { allowed: true };
  }

  router.post(
    '/packing-lists',
    requireStrictUserAuth,
    requirePermission('packing:write'),
    requirePermission('closet:read_own'),
    createIdempotencyMiddleware(db, 'POST /packing-lists', {
      checkReplayAccess: checkPackingReplayAccess,
    }),
    async (req, res) => {
      if (!enforcePackingWriteRateLimit(req, res)) return;
      const {
        closet_owner = req.user.defaultCloset,
        title = '',
        destination = '도쿄',
        start_date = getSeoulTodayIso(),
        end_date = getSeoulTodayIso(Date.now() + 2 * 86400000),
        climate = 'mild',
        items,
        lang = 'ko',
      } = req.body || {};

      const authz = resolveAuthorizedClosets(req, closet_owner, { mode: 'write' });
      if (!authz.ok) {
        return res.status(authz.status).json({ error: authz.error });
      }
      const cleanStartDate = parseIsoDateField(start_date);
      const cleanEndDate = parseIsoDateField(end_date);
      if (!cleanStartDate || !cleanEndDate) {
        return res.status(400).json({ error: INVALID_DATE_ERROR_KO, code: 'INVALID_DATE' });
      }
      if (cleanEndDate < cleanStartDate) {
        return res
          .status(400)
          .json({ error: '종료일은 시작일과 같거나 그 이후여야 해요.', code: 'INVALID_DATE_RANGE' });
      }
      const targetCloset = authz.primaryCloset;
      const safeClimate = sanitizeSafeClimate(climate);
      const cleanDestination =
        stripControlChars(String(destination || '도쿄')).trim().slice(0, 80) || '도쿄';
      const ctx = await loadClosetContextForPacking(targetCloset);

      if (Array.isArray(items)) {
        const incomingCount = items.filter(
          (it) => Boolean(it && typeof it === 'object' && !Array.isArray(it))
        ).length;
        if (incomingCount > MAX_PACKING_ITEMS) {
          return res.status(400).json({
            error: `패킹 목록에는 최대 ${MAX_PACKING_ITEMS}개까지 담을 수 있어요.`,
            code: 'PACKING_LIST_LIMIT_EXCEEDED',
            maxItems: MAX_PACKING_ITEMS,
          });
        }
      }

      let finalItems = Array.isArray(items)
        ? normalizePackingItems(items, ctx.ownedMap)
        : null;
      if (!finalItems) {
        finalItems = normalizePackingItems(
          buildTripPackingList({
            destination: cleanDestination,
            startDate: cleanStartDate,
            endDate: cleanEndDate,
            climate: safeClimate,
            garments: ctx.garments,
          }).items,
          ctx.ownedMap
        );
      }

      const cleanTitle =
        stripControlChars(String(title || `${cleanDestination} 패킹 리스트`))
          .trim()
          .slice(0, 120) || `${cleanDestination} 패킹 리스트`;
      let created;
      try {
        created = await withClosetWrite(
          db,
          buildClosetWriteOptions(req, targetCloset, 'editor'),
          async (conn) => {
            const r = await conn
              .prepare(`
                INSERT INTO packing_lists (closet_owner, title, destination, start_date, end_date, climate, items_json)
                VALUES (?, ?, ?, ?, ?, ?, ?)
              `)
              .run(
                targetCloset,
                cleanTitle,
                cleanDestination,
                cleanStartDate,
                cleanEndDate,
                safeClimate,
                JSON.stringify(finalItems)
              );
            return conn.prepare('SELECT * FROM packing_lists WHERE id = ?').get(r.lastInsertRowid);
          }
        );
      } catch (err) {
        if (isClosetAccessRevokedError(err)) {
          return res.status(403).json({ error: err.message, code: err.code });
        }
        throw err;
      }
      const reqLang = String(lang || 'ko').toLowerCase() === 'en' ? 'en' : 'ko';
      res.status(201).json({
        list: buildPackingListResponse(created, safeClimate, finalItems, 0, ctx, reqLang),
      });
    }
  );

  router.patch(
    '/packing-lists/:id',
    requireStrictUserAuth,
    requirePermission('packing:write'),
    requirePermission('closet:read_own'),
    async (req, res) => {
      if (!enforcePackingWriteRateLimit(req, res)) return;
      const id = parsePositivePackingId(req.params.id, res);
      if (id === null) return;

      const existing = await db.prepare('SELECT * FROM packing_lists WHERE id = ?').get(id);
      if (!existing) return res.status(404).json({ error: '패킹 리스트를 찾을 수 없습니다.' });
      if (!canWriteClosetOwner(req, existing.closet_owner)) {
        return res.status(403).json({ error: '다른 사용자의 패킹 리스트는 수정할 수 없습니다.' });
      }

      const ctx = await loadClosetContextForPacking(existing.closet_owner);
      const runTx =
        typeof db?.transaction === 'function' ? (fn) => db.transaction(fn) : (fn) => fn(db);
      let targetCloset = String(existing.closet_owner || '').trim();
      let patchOutcome;
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        try {
          // `db.transaction` (dbAdapter.js) already retries Postgres 40P01/40001 up to 3 times.
          patchOutcome = await runTx(async (conn) => {
            const txConn = conn || db;
            const lockedClosetKeys = await loadLockedReadableClosetKeys(
              txConn,
              req,
              targetCloset
            );
            const packingLockClause = txConn?.dialect === 'postgres' ? ' FOR UPDATE' : '';
            const fresh = await txConn
              .prepare(`SELECT * FROM packing_lists WHERE id = ?${packingLockClause}`)
              .get(id);
            if (!fresh) return { notFound: true };
            const freshClosetOwner = String(fresh.closet_owner || '').trim();
            if (freshClosetOwner !== targetCloset) {
              throw new PackingListMovedError(freshClosetOwner);
            }
            const { readableGarmentMap, readableUploadClosets } = await loadReadableGarmentAccess(
              req,
              lockedClosetKeys,
              txConn,
              { realClosets: [] }
            );
            const uploadCache = new Map();
            const rawStoredItems = safeParseJsonArray(fresh.items_json, []);
            let items = rawStoredItems;
            let shouldUpdateDb = false;

            if (Array.isArray(req.body?.items)) {
              const { visibleRaw, hiddenRaw } = await classifyStoredPackingItems(
                rawStoredItems,
                readableGarmentMap,
                readableUploadClosets,
                uploadCache,
                txConn
              );
              const mergeResult = mergePatchedPackingItems(
                req.body.items,
                visibleRaw,
                readableGarmentMap,
                hiddenRaw
              );
              if (mergeResult.limitExceeded) {
                return { limitExceeded: true };
              }
              items = mergeResult.items;
              shouldUpdateDb = true;
            } else if (Array.isArray(req.body?.swaps)) {
              const { visibleRaw } = await classifyStoredPackingItems(
                rawStoredItems,
                readableGarmentMap,
                readableUploadClosets,
                uploadCache,
                txConn
              );
              const swapped = swapStoredPackingItems(rawStoredItems, visibleRaw, req.body.swaps, readableGarmentMap);
              if (swapped) {
                items = swapped;
                shouldUpdateDb = true;
              }
            } else if (req.body?.toggleKey) {
              const toggleKey = sanitizeSafeToken(req.body.toggleKey, '', 64);
              if (toggleKey) {
                const { visibleRaw } = await classifyStoredPackingItems(
                  rawStoredItems,
                  readableGarmentMap,
                  readableUploadClosets,
                  uploadCache,
                  txConn
                );
                const visible = normalizePackingItems(visibleRaw, readableGarmentMap);
                const target = visibleRaw[visible.findIndex((item) => item.key === toggleKey)];
                const { checked } = req.body;
                if (target && (checked === undefined || typeof checked === 'boolean')) {
                  // Only legacy requests omit the target and flip the stored value.
                  const packed = checked ?? !(target.packed ?? target.checked);
                  items = rawStoredItems.map((item) =>
                    item === target ? { ...item, checked: packed, packed } : item
                  );
                  shouldUpdateDb = true;
                }
              }
            }

            if (shouldUpdateDb) {
              await txConn
                .prepare('UPDATE packing_lists SET items_json = ? WHERE id = ?')
                .run(JSON.stringify(items), id);
            }
            const storedAfter = shouldUpdateDb
              ? await txConn.prepare('SELECT * FROM packing_lists WHERE id = ?').get(id)
              : fresh;
            const storedRow = storedAfter || fresh;
            const { items: visibleItems, missingItemCount } = await filterReadablePackingItems(
              safeParseJsonArray(storedRow.items_json, []),
              readableGarmentMap,
              readableUploadClosets,
              uploadCache,
              txConn
            );
            return {
              notFound: false,
              fresh: storedRow,
              visibleItems,
              missingItemCount,
            };
          });
          break;
        } catch (err) {
          if (err instanceof PackingListMovedError) {
            if (attempt < 3 && err.nextClosetKey) {
              targetCloset = err.nextClosetKey;
              continue;
            }
            return res.status(409).json({
              error: '패킹 리스트가 다른 옷장으로 옮겨져 저장하지 못했어요. 다시 시도해 주세요.',
              code: 'PACKING_LIST_MOVED_CONFLICT',
            });
          }
          if (isClosetAccessRevokedError(err)) {
            return res.status(403).json({ error: err.message, code: err.code });
          }
          throw err;
        }
      }
      if (patchOutcome.notFound) {
        return res.status(404).json({ error: '패킹 리스트를 찾을 수 없습니다.' });
      }
      if (patchOutcome.limitExceeded) {
        return res.status(400).json({
          error: `패킹 목록에는 볼 수 없는 항목을 포함해 최대 ${MAX_PACKING_ITEMS}개까지 담을 수 있어요.`,
          code: 'PACKING_LIST_LIMIT_EXCEEDED',
          maxItems: MAX_PACKING_ITEMS,
        });
      }

      const { visibleItems, missingItemCount } = patchOutcome;
      const responseCtx =
        patchOutcome.fresh.closet_owner !== existing.closet_owner
          ? await loadClosetContextForPacking(patchOutcome.fresh.closet_owner)
          : ctx;
      const safeClimate = sanitizeSafeClimate(patchOutcome.fresh.climate);
      const reqLang = String(req.body?.lang || 'ko').toLowerCase() === 'en' ? 'en' : 'ko';
      res.json({
        ok: true,
        items: visibleItems,
        missing_item_count: missingItemCount,
        a2uiMessages: buildTravelPackingA2uiSurface({
          list: {
            id: patchOutcome.fresh.id,
            title: patchOutcome.fresh.title,
            destination: patchOutcome.fresh.destination,
            start_date: patchOutcome.fresh.start_date,
            end_date: patchOutcome.fresh.end_date,
            climate: safeClimate,
            items: visibleItems,
            missing_item_count: missingItemCount,
          },
          garments: responseCtx.garments,
          unwashedGarmentIds: responseCtx.unwashedGarmentIds,
          lang: reqLang,
        }),
      });
    }
  );

  router.delete(
    '/packing-lists/:id',
    requireStrictUserAuth,
    requirePermission('packing:write'),
    async (req, res) => {
      if (!enforcePackingWriteRateLimit(req, res)) return;
      const id = parsePositivePackingId(req.params.id, res);
      if (id === null) return;

      const existing = await db.prepare('SELECT * FROM packing_lists WHERE id = ?').get(id);
      if (!existing) return res.status(404).json({ error: '패킹 리스트를 찾을 수 없습니다.' });
      if (!canWriteClosetOwner(req, existing.closet_owner)) {
        return res.status(403).json({ error: '다른 사용자의 패킹 리스트는 삭제할 수 없습니다.' });
      }
      let deleteOutcome;
      try {
        deleteOutcome = await withClosetWrite(
          db,
          buildClosetWriteOptions(req, existing.closet_owner, 'editor'),
          async (conn) => {
            const fresh = await conn.prepare('SELECT closet_owner FROM packing_lists WHERE id = ?').get(id);
            if (!fresh) return { notFound: true };
            if (fresh.closet_owner !== existing.closet_owner) {
              await withClosetWrite(
                db,
                buildClosetWriteOptions(req, fresh.closet_owner, 'editor', { tx: conn }),
                () => {}
              );
            }
            await conn.prepare('DELETE FROM packing_lists WHERE id = ?').run(id);
            return { notFound: false };
          }
        );
      } catch (err) {
        if (isClosetAccessRevokedError(err)) {
          return res.status(403).json({ error: err.message, code: err.code });
        }
        throw err;
      }
      if (deleteOutcome.notFound) {
        return res.status(404).json({ error: '패킹 리스트를 찾을 수 없습니다.' });
      }
      res.json({ ok: true });
    }
  );
}

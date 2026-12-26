// VTON result cache: hash keys, in-memory LRU and on-disk cache with TTL sweeps.
// Split out of server/vtonService.js (W3); server/vtonService.js re-exports the public API.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import db, { storage } from '../db.js';
import {
  buildPendingStorageKeys,
  enqueuePendingStorageDeletions,
  ensurePendingStorageDeletionsTable,
} from '../pendingStorageDeletionService.js';
import { selectOptimalStudioKeyHex } from '../../src/services/weatherPromptBuilder.ts';
import { resolveEffectiveTopTuckMode } from '../../src/shared/topTuckMode.js';
import {
  CACHE_SCHEMA_VERSION,
  DEFAULT_GEMINI_VTON_MODEL,
  DEFAULT_ISO_VIEW_ANGLE,
  LOCAL_VTON_CACHE_TTL_MS,
  MAX_DISK_CACHE,
  MAX_MEM_CACHE,
  VTON_CACHE_DIR,
  VTON_STYLE_PRESET,
} from './constants.js';
import { sha256Hex } from './utils.js';

function resolveLocalVtonCacheTtlMs(overrideTtlMs) {
  if (overrideTtlMs !== undefined && overrideTtlMs !== null) {
    const parsed = Number(overrideTtlMs);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  const envVal = Number(process.env.VTON_LOCAL_CACHE_TTL_MS);
  if (Number.isFinite(envVal) && envVal > 0) return envVal;
  return LOCAL_VTON_CACHE_TTL_MS;
}

const FLAT_CACHE_KEY_RE = /^(combo|base)-[0-9a-f]{64}$/;
const SAFE_OWNER_DIR_RE = /^[a-zA-Z0-9_-]{1,80}$/;
const SAFE_RAW_OWNER_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const SAFE_CACHE_KEY_RE = /^(?:[a-zA-Z0-9_-]{1,80}\/)?(combo|base)-[0-9a-f]{64}$/;
const MEMBER_SCOPED_CACHE_KEY_RE = /^(u-[a-zA-Z0-9_-]{1,64})\/(?:combo|base)-[0-9a-f]{64}$/;

function extractMemberCacheOwnerPrefix(cacheKey) {
  const match = MEMBER_SCOPED_CACHE_KEY_RE.exec(String(cacheKey || ''));
  return match ? match[1] : null;
}

// Same value as ONBOARDING_DEMO_USERNAME; importing that module here would pull in login code.
const SHARED_DEMO_USERNAME = 'onboarding_demo';

/**
 * Checks whether the member owning a `u-<id>/...` cache key still exists in the DB.
 * The shared demo account counts as absent: it is emptied but its row stays, so a fitting that
 * started before the reset could otherwise leave the previous visitor's picture behind.
 * Fails closed (returns false) when the id is invalid or the lookup fails.
 * @param {string} ownerPrefix
 * @param {any} [targetDb]
 * @returns {Promise<boolean>}
 */
async function memberCacheOwnerExists(ownerPrefix, targetDb = db) {
  try {
    if (!ownerPrefix || !ownerPrefix.startsWith('u-')) return false;
    const rawId = ownerPrefix.slice(2);
    if (!/^\d+$/.test(rawId)) return false;
    const numericId = Number(rawId);
    if (!Number.isSafeInteger(numericId) || numericId <= 0) return false;
    if (!targetDb || typeof targetDb.prepare !== 'function') return false;
    const row = await targetDb
      .prepare('SELECT 1 AS ok FROM users WHERE id = ? AND username <> ?')
      .get(numericId, SHARED_DEMO_USERNAME);
    return Boolean(row);
  } catch {
    return false;
  }
}

/**
 * Computes the owner-scoped VTON cache directory prefix (`u-<id>`) for a member id.
 * Shared by cache writes and account deletion so both always address the exact same prefix.
 */
export function resolveVtonCacheOwnerPrefix(userId) {
  if (userId === undefined || userId === null) return null;
  const raw = String(userId).trim();
  if (!raw || raw === '0') return null;
  if (SAFE_RAW_OWNER_ID_RE.test(raw)) return `u-${raw}`;
  return `u-${sha256Hex(raw).slice(0, 24)}`;
}

export function buildOwnerVtonCacheKey(ownerPrefix, cacheKey) {
  if (!FLAT_CACHE_KEY_RE.test(String(cacheKey || ''))) {
    throw new Error('Invalid VTON cache key');
  }
  const cleanPrefix = String(ownerPrefix || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!SAFE_OWNER_DIR_RE.test(cleanPrefix)) {
    throw new Error('Invalid VTON cache owner prefix');
  }
  if (typeof storage?.buildOwnerVtonCacheKey === 'function') {
    return storage.buildOwnerVtonCacheKey(cleanPrefix, cacheKey);
  }
  return `${cleanPrefix}/${cacheKey}`;
}

/** @type {Map<string, { cacheKey: string, kind: 'combo' | 'base', model: string, nativeAlpha: boolean, checkLevel: 'raster' | 'vision', qcWarning: Record<string, any> | null, dataUrl: string, createdAt: number, lastAccessedAt: number }>} */
const memCache = new Map();

function normalizeCheckLevel(raw) {
  return raw === 'vision' ? 'vision' : 'raster';
}

function sanitizeNotificationPopup(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const code = typeof raw.code === 'string' ? raw.code.trim().slice(0, 80) : '';
  const messageKo = typeof raw.messageKo === 'string' ? raw.messageKo.trim().slice(0, 240) : '';
  const messageEn = typeof raw.messageEn === 'string' ? raw.messageEn.trim().slice(0, 240) : '';
  if (!code && !messageKo && !messageEn) return null;
  const durationMs = Number(raw.durationMs);
  return {
    code,
    durationMs: Number.isFinite(durationMs) && durationMs > 0 ? Math.round(durationMs) : 4000,
    messageKo,
    messageEn,
  };
}

function sanitizeQcWarning(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const qcStatus = typeof raw.qcStatus === 'string' ? raw.qcStatus.trim().slice(0, 64) : '';
  if (!qcStatus) return null;
  const popup = sanitizeNotificationPopup(raw.notificationPopup);
  const reasons = Array.isArray(raw.qcReasons)
    ? raw.qcReasons
        .map((r) => String(r || '').trim().slice(0, 120))
        .filter(Boolean)
        .slice(0, 24)
    : [];
  const fallbackReason =
    typeof raw.fallbackReason === 'string' && raw.fallbackReason.trim()
      ? raw.fallbackReason.trim().slice(0, 80)
      : null;
  const fallbackView =
    typeof raw.fallbackView === 'string' && raw.fallbackView.trim()
      ? raw.fallbackView.trim().slice(0, 64)
      : null;
  return {
    qcStatus,
    qcPassed: Boolean(raw.qcPassed),
    ...(raw.softQcFailure ? { softQcFailure: true } : {}),
    ...(fallbackReason ? { fallbackReason } : {}),
    ...(fallbackView ? { fallbackView } : {}),
    ...(typeof raw.frontOnlyDegraded === 'boolean'
      ? { frontOnlyDegraded: raw.frontOnlyDegraded }
      : {}),
    qcReasons: reasons,
    ...(popup ? { notificationPopup: popup } : {}),
  };
}

const PENDING_CACHE_TTL_MS = 90_000;
/** @type {Map<string, Set<{ settled: boolean, cancelled: boolean, directClaims: number, jobClaims: number, items: Array<{ cacheKey: string, kind: string, model: string, dataUrl: string, nativeAlpha?: boolean }>, keys: string[], promise: Promise<boolean>, resolve: (ok: boolean) => void, timer: ReturnType<typeof setTimeout> | null }>>} */
const pendingCacheByKey = new Map();
/** @type {WeakMap<object, { settled: boolean, cancelled: boolean, directClaims: number, jobClaims: number, items: Array<{ cacheKey: string, kind: string, model: string, dataUrl: string, nativeAlpha?: boolean }>, keys: string[], promise: Promise<boolean>, resolve: (ok: boolean) => void, timer: ReturnType<typeof setTimeout> | null }>} */
const pendingResultWrites = new WeakMap();

function removePendingTokenFromKeys(token) {
  if (token.timer) {
    clearTimeout(token.timer);
    token.timer = null;
  }
  for (const key of token.keys) {
    const waiters = pendingCacheByKey.get(key);
    if (!waiters) continue;
    waiters.delete(token);
    if (waiters.size === 0) {
      pendingCacheByKey.delete(key);
    }
  }
}

function registerPendingCacheWrites(result, rawItems = [], claims = {}) {
  if (!result || typeof result !== 'object' || !Array.isArray(rawItems) || rawItems.length === 0) {
    return false;
  }
  const validItems = rawItems.filter(
    (item) =>
      item &&
      SAFE_CACHE_KEY_RE.test(String(item.cacheKey || '')) &&
      typeof item.dataUrl === 'string' &&
      item.dataUrl.startsWith('data:image/')
  );
  if (validItems.length === 0) return false;
  const keys = Array.from(new Set(validItems.map((item) => item.cacheKey)));
  /** @type {(ok: boolean) => void} */
  let resolvePromise = () => {};
  const promise = new Promise((resolve) => {
    resolvePromise = resolve;
  });
  const token = {
    settled: false,
    cancelled: false,
    directClaims: Math.max(0, Math.floor(Number(claims?.directClaims) || 0)),
    jobClaims: Math.max(0, Math.floor(Number(claims?.jobClaims) || 0)),
    items: validItems,
    keys,
    promise,
    resolve: resolvePromise,
    /** @type {ReturnType<typeof setTimeout> | null} */
    timer: null,
  };
  token.timer = setTimeout(() => {
    if (token.settled) return;
    token.settled = true;
    token.cancelled = true;
    removePendingTokenFromKeys(token);
    token.resolve(false);
  }, PENDING_CACHE_TTL_MS);
  token.timer.unref?.();
  for (const key of keys) {
    let waiters = pendingCacheByKey.get(key);
    if (!waiters) {
      waiters = new Set();
      pendingCacheByKey.set(key, waiters);
    }
    waiters.add(token);
  }
  pendingResultWrites.set(result, token);
  return true;
}

async function waitForPendingCache(cacheKey) {
  const waiters = pendingCacheByKey.get(cacheKey);
  if (!waiters || waiters.size === 0) return;
  const snapshot = Array.from(waiters);
  await Promise.all(snapshot.map((token) => token.promise));
}

async function commitPendingVtonCache(result, options = {}) {
  if (!result || typeof result !== 'object') return false;
  const token = pendingResultWrites.get(result);
  if (!token || token.settled || token.cancelled) return false;
  const owner = options?.owner === 'direct' ? 'direct' : 'job';
  const checkLevel = owner === 'direct' ? normalizeCheckLevel(options?.level || 'vision') : 'raster';
  if (owner === 'job') {
    token.jobClaims = Math.max(0, token.jobClaims - 1);
    // Do not commit a raster-checked entry while a direct check of the same result is pending.
    if (token.directClaims > 0) {
      return false;
    }
  } else {
    token.directClaims = Math.max(0, token.directClaims - 1);
  }
  const excludedKinds = new Set(Array.isArray(options?.excludeKinds) ? options.excludeKinds : []);
  const qcWarning = checkLevel === 'vision' ? sanitizeQcWarning(options?.qcWarning) : null;
  token.settled = true;
  let allCommitted = true;
  try {
    for (const item of token.items) {
      if (excludedKinds.has(item.kind)) continue;
      if (token.cancelled) {
        allCommitted = false;
        break;
      }
      const wrote = await setCacheEntry(item.cacheKey, {
        ...item,
        checkLevel,
        qcWarning: item.kind === 'combo' ? qcWarning : null,
      });
      if (!wrote) {
        allCommitted = false;
      }
    }
  } catch {
    allCommitted = false;
  } finally {
    removePendingTokenFromKeys(token);
    pendingResultWrites.delete(result);
    token.resolve(allCommitted && !token.cancelled);
  }
  return allCommitted && !token.cancelled;
}

async function commitOrPromoteVtonCache(result, options = {}) {
  if (!result || typeof result !== 'object') return false;
  if (pendingResultWrites.has(result)) {
    return commitPendingVtonCache(result, options);
  }
  if (!result.cached || options?.owner !== 'direct' || !result.cacheKey) {
    return false;
  }
  if (normalizeCheckLevel(options?.level || 'vision') !== 'vision') return false;
  const existing = await getCacheEntryAsync(result.cacheKey);
  // Another request may have replaced the picture meanwhile: only the picture that was checked is raised.
  if (!existing || existing.dataUrl !== result.compositeImageUrl) return false;
  const qcWarning = sanitizeQcWarning(options?.qcWarning);
  return Boolean(
    await setCacheEntry(result.cacheKey, {
      kind: existing.kind,
      model: existing.model,
      dataUrl: existing.dataUrl,
      nativeAlpha: Boolean(existing.nativeAlpha),
      checkLevel: 'vision',
      qcWarning: existing.kind === 'combo' ? qcWarning : null,
    })
  );
}

function discardPendingVtonCache(result, options = {}) {
  if (!result || typeof result !== 'object') return false;
  const token = pendingResultWrites.get(result);
  if (!token || token.settled) return false;
  const owner = options?.owner === 'direct' ? 'direct' : 'job';
  if (owner === 'job') {
    token.jobClaims = Math.max(0, token.jobClaims - 1);
    if (token.directClaims > 0) {
      return false;
    }
  } else {
    token.directClaims = Math.max(0, token.directClaims - 1);
  }
  token.settled = true;
  token.cancelled = true;
  removePendingTokenFromKeys(token);
  pendingResultWrites.delete(result);
  token.resolve(false);
  return true;
}

const MAX_DELETED_OWNER_PREFIXES = 1024;
/** @type {Set<string>} */
const deletedOwnerPrefixes = new Set();

function recordDeletedOwnerPrefix(ownerPrefix) {
  if (deletedOwnerPrefixes.has(ownerPrefix)) {
    deletedOwnerPrefixes.delete(ownerPrefix);
  }
  while (deletedOwnerPrefixes.size >= MAX_DELETED_OWNER_PREFIXES) {
    const oldest = deletedOwnerPrefixes.values().next().value;
    if (oldest === undefined) break;
    deletedOwnerPrefixes.delete(oldest);
  }
  deletedOwnerPrefixes.add(ownerPrefix);
}

/** @type {Map<string, { gen: number, pendingReads: number, pendingDeletes: number }>} */
const cloudKeyStates = new Map();

function getOrCreateCloudKeyState(cacheKey) {
  let state = cloudKeyStates.get(cacheKey);
  if (!state) {
    state = { gen: 0, pendingReads: 0, pendingDeletes: 0 };
    cloudKeyStates.set(cacheKey, state);
  }
  return state;
}

function pruneCloudKeyState(cacheKey, state) {
  if (
    state.pendingReads <= 0 &&
    state.pendingDeletes <= 0 &&
    cloudKeyStates.get(cacheKey) === state
  ) {
    cloudKeyStates.delete(cacheKey);
  }
}

function hasPendingCloudDelete(cacheKey) {
  const state = cloudKeyStates.get(cacheKey);
  return Boolean(state && state.pendingDeletes > 0);
}

function beginCloudRead(cacheKey) {
  const existing = cloudKeyStates.get(cacheKey);
  if (existing && existing.pendingDeletes > 0) return null;
  const state = getOrCreateCloudKeyState(cacheKey);
  state.pendingReads += 1;
  return { cacheKey, state, gen: state.gen };
}

function isCloudReadValid(read) {
  return read.state.gen === read.gen && read.state.pendingDeletes === 0;
}

function endCloudRead(read) {
  read.state.pendingReads -= 1;
  pruneCloudKeyState(read.cacheKey, read.state);
}

function bumpCloudKeyGen(cacheKey) {
  const state = cloudKeyStates.get(cacheKey);
  if (state) state.gen += 1;
}

function beginPendingCloudDelete(cacheKey) {
  const state = getOrCreateCloudKeyState(cacheKey);
  state.gen += 1;
  state.pendingDeletes += 1;
  return state;
}

function endPendingCloudDelete(cacheKey, state) {
  state.pendingDeletes -= 1;
  pruneCloudKeyState(cacheKey, state);
}

let diskCacheReady = false;

function ensureDiskCacheDir() {
  if (diskCacheReady) return true;
  try {
    fs.mkdirSync(VTON_CACHE_DIR, { recursive: true });
    diskCacheReady = true;
    return true;
  } catch {
    return false;
  }
}

/**
 * Computes deterministic SHA-256 `baseHash` and `comboHash` from normalized profile and sorted slot signatures.
 */
export function computeVtonHashes(normalizedProfile, resolvedSlots = {}) {
  const layoutKey = normalizedProfile.turnaroundSheet
    ? normalizedProfile.turnaroundLayout === 'turnaround_3x2'
      ? 'turnaround_3x2'
      : 'turnaround_4x2'
    : `single_${normalizedProfile.viewAngleDeg ?? DEFAULT_ISO_VIEW_ANGLE}`;
  const styleMode = normalizedProfile.styleMode || VTON_STYLE_PRESET;
  const weatherKey =
    normalizedProfile.weatherMood?.effectiveWeather ||
    normalizedProfile.weatherMood?.key ||
    'clear';

  const hasUnderwearSlots = Boolean(resolvedSlots.underwear || resolvedSlots.underwear_top);
  const hasOuterClothingSlots = Boolean(
    resolvedSlots.outer ||
      resolvedSlots.outer_mid ||
      resolvedSlots.top ||
      resolvedSlots.top_mid ||
      resolvedSlots.bottom ||
      resolvedSlots.onepiece ||
      resolvedSlots.dress
  );
  const isUnderwearLookbook = hasUnderwearSlots && !hasOuterClothingSlots;

  const effectiveTopTuckMode = resolveEffectiveTopTuckMode(
    normalizedProfile.topTuckMode,
    resolvedSlots,
    { saggingFit: Boolean(normalizedProfile.saggingFit) }
  );

  const basePayload = {
    v: CACHE_SCHEMA_VERSION,
    styleMode,
    weatherKey,
    layoutKey,
    saggingFit: normalizedProfile.saggingFit ? 'v4-untucked-overhang-sag' : false,
    ...(effectiveTopTuckMode !== 'auto' ? { topTuckMode: effectiveTopTuckMode } : {}),
    underwearLookbook: isUnderwearLookbook ? 'v2-intimates-lookbook' : false,
    avatarConfigHash: normalizedProfile.avatarConfigHash || null,
    gender: normalizedProfile.gender || 'unisex',
    framePreset: normalizedProfile.framePreset,
    archetypePreset: normalizedProfile.archetypePreset,
    dominantHand: normalizedProfile.dominantHand || 'right',
    chestForm: normalizedProfile.chestForm,
    mstLevel: normalizedProfile.mstLevel,
    mstUndertone: normalizedProfile.mstUndertone,
    skinToneHex: normalizedProfile.skinToneHex,
    personalColor: normalizedProfile.personalColor,
    heightCm: normalizedProfile.heightCm,
    weightKg: normalizedProfile.weightKg,
    ...(normalizedProfile.bodyFatPct !== null && normalizedProfile.bodyFatPct !== undefined
      ? { bodyFatPct: normalizedProfile.bodyFatPct }
      : {}),
    ...(normalizedProfile.inbodyType ? { inbodyType: normalizedProfile.inbodyType } : {}),
    bodyShape: normalizedProfile.bodyShape,
    shoulderScale: normalizedProfile.shoulderScale,
    chestScale: normalizedProfile.chestScale,
    waistScale: normalizedProfile.waistScale,
    abdomenScale: normalizedProfile.abdomenScale,
    hipScale: normalizedProfile.hipScale,
    gluteScale: normalizedProfile.gluteScale,
    armMassScale: normalizedProfile.armMassScale,
    legMassScale: normalizedProfile.legMassScale,
    legLengthScale: normalizedProfile.legLengthScale,
    muscleDefinition: normalizedProfile.muscleDefinition,
    autoCoupleWithBmi: normalizedProfile.autoCoupleWithBmi,
    faceSoftnessBias: normalizedProfile.faceSoftnessBias,
    neckThicknessBias: normalizedProfile.neckThicknessBias,
    torsoSoftnessBias: normalizedProfile.torsoSoftnessBias,
    limbSoftnessBias: normalizedProfile.limbSoftnessBias,
    extremityPlumpnessBias: normalizedProfile.extremityPlumpnessBias,
    headShape: normalizedProfile.headShape,
    eyeShape: normalizedProfile.eyeShape,
    eyeSizeScale: normalizedProfile.eyeSizeScale,
    noseWidthScale: normalizedProfile.noseWidthScale,
    lipFullnessScale: normalizedProfile.lipFullnessScale,
    browStrength: normalizedProfile.browStrength,
    hairStyle: normalizedProfile.hairStyle,
    hairColorHex: normalizedProfile.hairColorHex,
    facialHair: normalizedProfile.facialHair,
    portraitHash: normalizedProfile.portraitHash || null,
  };
  const baseHash = sha256Hex(JSON.stringify(basePayload));

  const sortedSlotSignatures = Object.keys(resolvedSlots)
    .sort()
    .map((slot) => {
      const item = resolvedSlots[slot];
      return {
        slot,
        id: item.id ?? null,
        category: item.category,
        subcategory: item.subcategory,
        name: item.name,
        colorName: item.colorName,
        colorHex: item.colorHex,
        fabric: item.fabric,
        formality: item.formality,
        neckline: item.garmentDetails?.neckline || null,
        imageDigest: item.imageDigest || 'none',
      };
    });

  const studioKeyHex = selectOptimalStudioKeyHex(
    sortedSlotSignatures.map((sig) => ({
      slot: sig.slot,
      category: sig.category,
      colorHex: sig.colorHex,
      colorName: sig.colorName,
      name: sig.name,
    }))
  );

  const isStandaloneNoOuterLook =
    !isUnderwearLookbook &&
    !resolvedSlots.outer &&
    !resolvedSlots.outer_mid &&
    !resolvedSlots.top_mid &&
    Boolean(resolvedSlots.top || resolvedSlots.onepiece || resolvedSlots.dress);

  const comboHash = sha256Hex(
    JSON.stringify({
      v: CACHE_SCHEMA_VERSION,
      styleMode,
      weatherKey,
      layoutKey,
      studioKeyHex,
      baseHash,
      masterAnchorHash: normalizedProfile.masterAnchorHash || null,
      ...(isStandaloneNoOuterLook ? { noOuterLock: 'v1-no-outer' } : {}),
      slots: sortedSlotSignatures,
    })
  );

  return { baseHash, comboHash };
}

let lastDiskSweepAtMs = 0;

function maybeSweepDiskCacheOnRead(nowMs, ttlMs) {
  const sweepIntervalMs = Math.min(ttlMs, 15 * 60 * 1000);
  if (nowMs - lastDiskSweepAtMs < sweepIntervalMs) return;
  lastDiskSweepAtMs = nowMs;
  sweepDiskCache();
}

function getCacheEntry(cacheKey) {
  if (!SAFE_CACHE_KEY_RE.test(cacheKey)) return null;
  const ownerPrefix = extractMemberCacheOwnerPrefix(cacheKey);
  if (ownerPrefix && deletedOwnerPrefixes.has(ownerPrefix)) {
    memCache.delete(cacheKey);
    return null;
  }

  const now = Date.now();
  const ttlMs = resolveLocalVtonCacheTtlMs();

  const memHit = memCache.get(cacheKey);
  if (memHit && typeof memHit.dataUrl === 'string' && memHit.dataUrl.startsWith('data:image/')) {
    const createdAt = Number(memHit.createdAt) || 0;
    if (createdAt > 0 && now - createdAt > ttlMs) {
      memCache.delete(cacheKey);
    } else {
      memCache.delete(cacheKey);
      const refreshedHit = { ...memHit, lastAccessedAt: now };
      memCache.set(cacheKey, refreshedHit);
      return refreshedHit;
    }
  }

  if (!ensureDiskCacheDir()) return null;
  maybeSweepDiskCacheOnRead(now, ttlMs);

  const cacheRoot = path.resolve(VTON_CACHE_DIR);
  const filePath = path.resolve(VTON_CACHE_DIR, `${cacheKey}.json`);
  if (!filePath.startsWith(`${cacheRoot}${path.sep}`)) return null;

  try {
    if (!fs.existsSync(filePath)) return null;
    const st = fs.statSync(filePath);
    if (!st.isFile() || now - st.mtimeMs > ttlMs) {
      try {
        fs.unlinkSync(filePath);
      } catch {
        // ignore expired cache unlink race
      }
      memCache.delete(cacheKey);
      return null;
    }

    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (
      !parsed ||
      typeof parsed.dataUrl !== 'string' ||
      !parsed.dataUrl.startsWith('data:image/') ||
      (parsed.cacheKey !== undefined && parsed.cacheKey !== cacheKey)
    ) {
      return null;
    }
    const parsedCreatedAt = Number(parsed.createdAt) || st.mtimeMs;
    if (now - parsedCreatedAt > ttlMs) {
      try {
        fs.unlinkSync(filePath);
      } catch {
        // ignore expired cache unlink race
      }
      memCache.delete(cacheKey);
      return null;
    }
    try {
      // Update access time only while preserving creation/write mtime so 24h TTL remains strict
      fs.utimesSync(filePath, new Date(now), st.mtime);
    } catch {
      // ignore atime touch failure
    }
    const entry = {
      cacheKey,
      kind: parsed.kind === 'base' ? 'base' : 'combo',
      model: String(parsed.model || DEFAULT_GEMINI_VTON_MODEL),
      nativeAlpha: Boolean(parsed.nativeAlpha),
      checkLevel: normalizeCheckLevel(parsed.checkLevel),
      qcWarning: sanitizeQcWarning(parsed.qcWarning),
      dataUrl: parsed.dataUrl,
      createdAt: parsedCreatedAt,
      lastAccessedAt: now,
    };
    if (!setMemCacheEntry(cacheKey, entry)) {
      return null;
    }
    return entry;
  } catch {
    return null;
  }
}

/**
 * Looks up a VTON cache entry in RAM, local disk, then shared cloud storage.
 * Member-prefixed keys (`u-<id>/...`) are re-verified after the cloud read and
 * guarded by `deletedOwnerPrefixes` so a read racing with account deletion
 * cannot repopulate memory or return deleted data.
 * @param {string} cacheKey
 * @param {{ db?: any, storage?: any, memberExists?: (ownerPrefix: string) => Promise<boolean> }} [deps]
 */
async function getCacheEntryAsync(cacheKey, deps = {}) {
  if (!SAFE_CACHE_KEY_RE.test(cacheKey)) return null;
  if (hasPendingCloudDelete(cacheKey)) return null;
  const ownerPrefix = extractMemberCacheOwnerPrefix(cacheKey);
  if (ownerPrefix && deletedOwnerPrefixes.has(ownerPrefix)) {
    memCache.delete(cacheKey);
    return null;
  }

  // Wait until any in-progress QC check for this key commits or discards so unchecked images stay hidden.
  if (pendingCacheByKey.has(cacheKey)) {
    await waitForPendingCache(cacheKey);
    if (hasPendingCloudDelete(cacheKey)) return null;
    if (ownerPrefix && deletedOwnerPrefixes.has(ownerPrefix)) {
      memCache.delete(cacheKey);
      return null;
    }
  }

  const targetDb = deps.db ?? db;
  const localHit = getCacheEntry(cacheKey);
  if (localHit) {
    // The account may have been deleted through another server, whose memory this one does not share.
    if (!ownerPrefix) return localHit;
    const localRead = beginCloudRead(cacheKey);
    if (!localRead) return null;
    try {
      const gone =
        !(await buildMemberExistsChecker(targetDb, deps.memberExists)(ownerPrefix)) ||
        deletedOwnerPrefixes.has(ownerPrefix);
      if (gone) {
        invalidateVtonCacheEntry(cacheKey, { includeCloud: false });
        return null;
      }
      if (!isCloudReadValid(localRead)) return null;
      return localHit;
    } finally {
      endCloudRead(localRead);
    }
  }

  const targetStorage = deps.storage ?? storage;
  if (!targetStorage?.scratchBucket || typeof targetStorage.getVtonCache !== 'function') {
    return null;
  }
  const cloudRead = beginCloudRead(cacheKey);
  if (!cloudRead) return null;
  try {
    const rawBuf = await targetStorage.getVtonCache(`${cacheKey}.json`);
    if (!rawBuf || rawBuf.length === 0) return null;
    if (!isCloudReadValid(cloudRead)) {
      return null;
    }
    if (ownerPrefix && deletedOwnerPrefixes.has(ownerPrefix)) {
      memCache.delete(cacheKey);
      return null;
    }
    const parsed = JSON.parse(rawBuf.toString('utf8'));
    if (
      !parsed ||
      typeof parsed.dataUrl !== 'string' ||
      !parsed.dataUrl.startsWith('data:image/') ||
      (parsed.cacheKey !== undefined && parsed.cacheKey !== cacheKey)
    ) {
      return null;
    }
    const now = Date.now();
    const ttlMs = resolveLocalVtonCacheTtlMs();
    const parsedCreatedAt = Number(parsed.createdAt);
    // 공유 저장소 응답도 생성 시각과 24시간 만료 기준을 통과해야 반환한다.
    if (
      !Number.isFinite(parsedCreatedAt) ||
      parsedCreatedAt <= 0 ||
      now - parsedCreatedAt > ttlMs
    ) {
      return null;
    }
    const entry = {
      cacheKey,
      kind: parsed.kind === 'base' ? 'base' : 'combo',
      model: String(parsed.model || DEFAULT_GEMINI_VTON_MODEL),
      nativeAlpha: Boolean(parsed.nativeAlpha),
      checkLevel: normalizeCheckLevel(parsed.checkLevel),
      qcWarning: sanitizeQcWarning(parsed.qcWarning),
      dataUrl: parsed.dataUrl,
      createdAt: parsedCreatedAt,
      lastAccessedAt: now,
    };
    if (ownerPrefix) {
      const checkMember = buildMemberExistsChecker(targetDb, deps.memberExists);
      const memberStillExists = await checkMember(ownerPrefix);
      if (!memberStillExists || deletedOwnerPrefixes.has(ownerPrefix)) {
        memCache.delete(cacheKey);
        return null;
      }
    }
    if (!isCloudReadValid(cloudRead)) {
      return null;
    }
    if (!setMemCacheEntry(cacheKey, entry)) {
      return null;
    }
    return entry;
  } catch {
    return null;
  } finally {
    endCloudRead(cloudRead);
  }
}

function setMemCacheEntry(cacheKey, entry) {
  const ownerPrefix = extractMemberCacheOwnerPrefix(cacheKey);
  if (ownerPrefix && deletedOwnerPrefixes.has(ownerPrefix)) {
    memCache.delete(cacheKey);
    return false;
  }
  if (memCache.has(cacheKey)) {
    memCache.delete(cacheKey);
  }
  while (memCache.size >= MAX_MEM_CACHE) {
    const oldestKey = memCache.keys().next().value;
    if (oldestKey === undefined) break;
    memCache.delete(oldestKey);
  }
  memCache.set(cacheKey, entry);
  return true;
}

/**
 * Sweeps expired temporary VTON disk cache entries (older than `ttlMs` by `mtimeMs`),
 * stale `.tmp` files, and LRU overflow entries above `maxEntries`.
 */
export function sweepLocalVtonDiskCache({
  cacheDir = VTON_CACHE_DIR,
  ttlMs = resolveLocalVtonCacheTtlMs(),
  nowMs = Date.now(),
  maxEntries = MAX_DISK_CACHE,
} = {}) {
  const summary = { removedExpired: 0, removedOverflow: 0, remaining: 0 };
  if (!cacheDir || !fs.existsSync(cacheDir)) return summary;

  const cacheRoot = path.resolve(cacheDir);
  const effectiveTtlMs = resolveLocalVtonCacheTtlMs(ttlMs);
  const effectiveMaxEntries = Math.max(1, Math.floor(Number(maxEntries) || MAX_DISK_CACHE));

  try {
    const jsonFiles = [];
    const scanDirs = [{ dirPath: cacheRoot, keyPrefix: '' }];

    for (const topName of fs.readdirSync(cacheRoot)) {
      if (!SAFE_OWNER_DIR_RE.test(topName)) continue;
      const subPath = path.resolve(cacheRoot, topName);
      if (!subPath.startsWith(`${cacheRoot}${path.sep}`)) continue;
      try {
        if (fs.statSync(subPath).isDirectory()) {
          scanDirs.push({ dirPath: subPath, keyPrefix: `${topName}/` });
        }
      } catch {
        // ignore stat race
      }
    }

    for (const { dirPath, keyPrefix } of scanDirs) {
      const names = fs.readdirSync(dirPath);
      for (const name of names) {
        const fullPath = path.resolve(dirPath, name);
        if (!fullPath.startsWith(`${cacheRoot}${path.sep}`)) continue;

        if (name.endsWith('.tmp')) {
          try {
            const st = fs.statSync(fullPath);
            if (nowMs - st.mtimeMs > 5 * 60 * 1000) {
              fs.unlinkSync(fullPath);
            }
          } catch {
            // ignore transient tmp cleanup error
          }
          continue;
        }

        if (!name.endsWith('.json')) continue;
        const baseKey = `${keyPrefix}${name.slice(0, -5)}`;
        if (!SAFE_CACHE_KEY_RE.test(baseKey)) continue;

        try {
          const st = fs.statSync(fullPath);
          if (!st.isFile()) continue;

          if (nowMs - st.mtimeMs > effectiveTtlMs) {
            try {
              fs.unlinkSync(fullPath);
              summary.removedExpired += 1;
            } catch {
              // ignore unlink race
            }
            if (cacheRoot === path.resolve(VTON_CACHE_DIR)) {
              memCache.delete(baseKey);
            }
            continue;
          }

          jsonFiles.push({ fullPath, baseKey, mtimeMs: st.mtimeMs });
        } catch {
          // ignore stat race
        }
      }
    }

    if (jsonFiles.length > effectiveMaxEntries) {
      const sortedFiles = [...jsonFiles].sort((a, b) => a.mtimeMs - b.mtimeMs);
      const excessCount = sortedFiles.length - effectiveMaxEntries;
      for (let i = 0; i < excessCount; i += 1) {
        try {
          fs.unlinkSync(sortedFiles[i].fullPath);
          summary.removedOverflow += 1;
        } catch {
          // ignore unlink race
        }
        if (cacheRoot === path.resolve(VTON_CACHE_DIR)) {
          memCache.delete(sortedFiles[i].baseKey);
        }
      }
    }

    summary.remaining = Math.max(0, jsonFiles.length - summary.removedOverflow);
  } catch {
    // ignore sweep error
  }
  return summary;
}

function sweepDiskCache() {
  if (!ensureDiskCacheDir()) return;
  lastDiskSweepAtMs = Date.now();
  sweepLocalVtonDiskCache({
    cacheDir: VTON_CACHE_DIR,
    ttlMs: resolveLocalVtonCacheTtlMs(),
    nowMs: lastDiskSweepAtMs,
    maxEntries: MAX_DISK_CACHE,
  });
}

function buildCachePayload(
  cacheKey,
  { kind, model, dataUrl, nativeAlpha = false, checkLevel = 'raster', qcWarning = null }
) {
  const now = Date.now();
  /** @type {'combo' | 'base'} */
  const entryKind = kind === 'base' ? 'base' : 'combo';
  const normalizedCheckLevel = normalizeCheckLevel(checkLevel);
  const cleanWarning = normalizedCheckLevel === 'vision' ? sanitizeQcWarning(qcWarning) : null;
  const entry = {
    cacheKey,
    kind: entryKind,
    model: String(model || DEFAULT_GEMINI_VTON_MODEL),
    nativeAlpha: Boolean(nativeAlpha),
    checkLevel: normalizedCheckLevel,
    qcWarning: cleanWarning,
    dataUrl,
    createdAt: now,
    lastAccessedAt: now,
  };
  const payload = JSON.stringify({
    cacheKey,
    kind: entry.kind,
    model: entry.model,
    nativeAlpha: entry.nativeAlpha,
    checkLevel: entry.checkLevel,
    ...(cleanWarning ? { qcWarning: cleanWarning } : {}),
    createdAt: entry.createdAt,
    dataUrl: entry.dataUrl,
  });
  return { entry, payload };
}

function writeLocalDiskCache(cacheKey, payload, cacheDir = VTON_CACHE_DIR, { sweep = true } = {}) {
  const isDefaultDir = path.resolve(cacheDir) === path.resolve(VTON_CACHE_DIR);
  if (isDefaultDir && !ensureDiskCacheDir()) return false;
  if (!isDefaultDir) {
    try {
      fs.mkdirSync(cacheDir, { recursive: true });
    } catch {
      return false;
    }
  }
  const cacheRoot = path.resolve(cacheDir);
  const targetPath = path.resolve(cacheRoot, `${cacheKey}.json`);
  if (!targetPath.startsWith(`${cacheRoot}${path.sep}`)) return false;

  const tmpPath = path.resolve(
    cacheRoot,
    `${cacheKey}.${process.pid}.${crypto.randomUUID()}.tmp`
  );
  if (!tmpPath.startsWith(`${cacheRoot}${path.sep}`)) return false;

  try {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(tmpPath, payload, 'utf8');
    fs.renameSync(tmpPath, targetPath);
    if (sweep && isDefaultDir) sweepDiskCache();
    return true;
  } catch {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore tmp cleanup failure
    }
    return false;
  }
}

function removeLocalDiskCacheEntry(cacheKey, cacheDir = VTON_CACHE_DIR) {
  const cacheRoot = path.resolve(cacheDir);
  const targetPath = path.resolve(cacheRoot, `${cacheKey}.json`);
  if (!targetPath.startsWith(`${cacheRoot}${path.sep}`)) return;
  try {
    if (fs.existsSync(targetPath)) fs.unlinkSync(targetPath);
  } catch {
    // ignore unlink race
  }
  const parentDir = path.dirname(targetPath);
  if (parentDir !== cacheRoot && parentDir.startsWith(`${cacheRoot}${path.sep}`)) {
    try {
      fs.rmdirSync(parentDir);
    } catch {
      // ignore non-empty or already-removed directory
    }
  }
}

function buildMemberExistsChecker(targetDb, customCheck) {
  if (typeof customCheck === 'function') {
    return async (prefix) => {
      try {
        return Boolean(await customCheck(prefix));
      } catch {
        return false;
      }
    };
  }
  return (prefix) => memberCacheOwnerExists(prefix, targetDb);
}

async function enqueueFailedMemberCacheDeletion(targetDb, cloudKey) {
  await ensurePendingStorageDeletionsTable(targetDb);
  const storageKeys = buildPendingStorageKeys({ vtonCacheKeys: [cloudKey] });
  if (storageKeys.length === 0) {
    throw new Error(`Invalid VTON cache storage key for deletion queue: ${cloudKey}`);
  }
  const queued = await enqueuePendingStorageDeletions(targetDb, storageKeys);
  if (queued === 0) {
    throw new Error(`Failed to enqueue VTON cache deletion: ${cloudKey}`);
  }
}

async function rollbackMemberScopedCacheWrite(
  cacheKey,
  cloudKey,
  cacheDir,
  hasCloudWrite,
  targetStorage,
  targetDb
) {
  memCache.delete(cacheKey);
  removeLocalDiskCacheEntry(cacheKey, cacheDir);
  if (!hasCloudWrite) return;
  try {
    if (typeof targetStorage.deleteVtonCacheKey !== 'function') {
      throw new Error('Storage adapter does not implement deleteVtonCacheKey');
    }
    await targetStorage.deleteVtonCacheKey(cloudKey);
  } catch (deleteErr) {
    try {
      await enqueueFailedMemberCacheDeletion(targetDb, cloudKey);
    } catch (queueErr) {
      console.warn(
        '[VTON Cache] Failed to remove or enqueue deleted member cache object:',
        deleteErr?.message || deleteErr,
        queueErr?.message || queueErr
      );
    }
  }
}

/**
 * Writes a member-scoped (`u-<id>/...`) VTON cache entry only while the member exists:
 * checks before writing, writes locally and awaits cloud write, checks again, and rolls
 * back RAM/local/cloud (queueing failed cloud deletes) if the member is gone or the
 * prefix was invalidated in this process. Fails closed when the existence check throws.
 * @param {string} cacheKey
 * @param {string} ownerPrefix
 * @param {{ cacheKey: string, kind: 'combo' | 'base', model: string, nativeAlpha: boolean, dataUrl: string, createdAt: number, lastAccessedAt: number }} entry
 * @param {string} payload
 * @param {{ db?: any, storage?: any, cacheDir?: string, memberExists?: (ownerPrefix: string) => Promise<boolean> }} [deps]
 * @returns {Promise<boolean>}
 */
async function writeMemberScopedCacheEntry(cacheKey, ownerPrefix, entry, payload, deps = {}) {
  const targetDb = deps.db ?? db;
  const targetStorage = deps.storage ?? storage;
  const cacheDir = deps.cacheDir ?? VTON_CACHE_DIR;
  const checkMember = buildMemberExistsChecker(targetDb, deps.memberExists);

  if (!(await checkMember(ownerPrefix))) return false;
  // If the member leaves from here on, the second check below still removes this write.
  deletedOwnerPrefixes.delete(ownerPrefix);

  const cloudKey = `${cacheKey}.json`;
  const hasCloudWrite =
    Boolean(targetStorage?.scratchBucket) && typeof targetStorage.putVtonCache === 'function';
  const wroteLocal = writeLocalDiskCache(cacheKey, payload, cacheDir, { sweep: false });

  if (hasCloudWrite) {
    try {
      await targetStorage.putVtonCache(cloudKey, Buffer.from(payload, 'utf8'), 'application/json');
    } catch {
      // Best-effort GCS scratch write; still re-check member existence below
    }
  }

  const memberStillExists = await checkMember(ownerPrefix);
  if (!memberStillExists || deletedOwnerPrefixes.has(ownerPrefix)) {
    await rollbackMemberScopedCacheWrite(
      cacheKey,
      cloudKey,
      cacheDir,
      hasCloudWrite,
      targetStorage,
      targetDb
    );
    return false;
  }

  if (wroteLocal && path.resolve(cacheDir) === path.resolve(VTON_CACHE_DIR)) {
    sweepDiskCache();
  }
  return setMemCacheEntry(cacheKey, entry);
}

/**
 * Writes a VTON cache entry. Member-prefixed keys (`u-<id>/...`) are gated by
 * `writeMemberScopedCacheEntry` and return a Promise; shared keys write synchronously.
 * @param {string} cacheKey
 * @param {{ kind: string, model: string, dataUrl: string, nativeAlpha?: boolean, checkLevel?: 'raster' | 'vision', qcWarning?: Record<string, any> | null }} entryData
 * @param {{ db?: any, storage?: any, cacheDir?: string, memberExists?: (ownerPrefix: string) => Promise<boolean> }} [deps]
 * @returns {boolean | Promise<boolean>}
 */
function setCacheEntry(
  cacheKey,
  { kind, model, dataUrl, nativeAlpha = false, checkLevel = 'raster', qcWarning = null },
  deps = {}
) {
  if (!SAFE_CACHE_KEY_RE.test(cacheKey)) return false;
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) return false;

  const { entry, payload } = buildCachePayload(cacheKey, {
    kind,
    model,
    dataUrl,
    nativeAlpha,
    checkLevel,
    qcWarning,
  });
  const ownerPrefix = extractMemberCacheOwnerPrefix(cacheKey);
  if (ownerPrefix) {
    return writeMemberScopedCacheEntry(cacheKey, ownerPrefix, entry, payload, deps);
  }

  const targetStorage = deps.storage ?? storage;
  const cacheDir = deps.cacheDir ?? VTON_CACHE_DIR;

  setMemCacheEntry(cacheKey, entry);

  if (targetStorage?.scratchBucket && typeof targetStorage.putVtonCache === 'function') {
    queueSharedCloudWork(cacheKey, () =>
      targetStorage.putVtonCache(`${cacheKey}.json`, Buffer.from(payload, 'utf8'), 'application/json')
    ).catch(() => {
      // Best-effort GCS scratch write; RAM/disk cache still active
    });
  }

  writeLocalDiskCache(cacheKey, payload, cacheDir, { sweep: true });
  return true;
}

function removeLocalVtonCacheEntry(cacheKey) {
  let removed = memCache.delete(cacheKey);
  if (ensureDiskCacheDir()) {
    const cacheRoot = path.resolve(VTON_CACHE_DIR);
    const targetPath = path.resolve(cacheRoot, `${cacheKey}.json`);
    if (targetPath.startsWith(`${cacheRoot}${path.sep}`) && fs.existsSync(targetPath)) {
      try {
        fs.unlinkSync(targetPath);
        removed = true;
      } catch {
        // ignore disk unlink error
      }
    }
  }
  return removed;
}

// Cloud writes and deletes of one shared key run one after another, in the order they were asked for.
const sharedCloudWork = new Map();

function queueSharedCloudWork(cacheKey, work) {
  const result = (sharedCloudWork.get(cacheKey) ?? Promise.resolve()).then(work);
  const settled = result
    .catch(() => {})
    .then(() => {
      if (sharedCloudWork.get(cacheKey) === settled) sharedCloudWork.delete(cacheKey);
    });
  sharedCloudWork.set(cacheKey, settled);
  return result;
}

async function deleteCloudVtonCacheEntry(cacheKey, targetStorage) {
  if (!targetStorage?.scratchBucket || typeof targetStorage.deleteVtonCacheKey !== 'function') {
    return false;
  }
  const cloudKey = `${cacheKey}.json`;
  const state = beginPendingCloudDelete(cacheKey);
  try {
    return Boolean(
      await queueSharedCloudWork(cacheKey, () => targetStorage.deleteVtonCacheKey(cloudKey))
    );
  } catch (err) {
    console.warn('[VTON Cache] Failed to delete cloud cache entry:', err?.message || err);
    return false;
  } finally {
    endPendingCloudDelete(cacheKey, state);
  }
}

/**
 * Invalidates one VTON cache entry from memory, local disk, and (when configured)
 * cloud storage without affecting any other storage object.
 * @param {string} cacheKey
 * @param {{ storage?: any, includeCloud?: boolean }} [deps]
 */
export function invalidateVtonCacheEntry(cacheKey, deps = {}) {
  if (typeof cacheKey !== 'string' || !SAFE_CACHE_KEY_RE.test(cacheKey)) return false;
  const removed = removeLocalVtonCacheEntry(cacheKey);
  bumpCloudKeyGen(cacheKey);
  if (deps?.includeCloud !== false) {
    void deleteCloudVtonCacheEntry(cacheKey, deps?.storage ?? storage);
  }
  return removed;
}

/**
 * Invalidates one VTON cache entry from memory, local disk, and cloud storage,
 * awaiting cloud removal while logging and swallowing cloud deletion failures.
 * @param {string} cacheKey
 * @param {{ storage?: any }} [deps]
 */
async function invalidateVtonCacheEntryAsync(cacheKey, deps = {}) {
  if (typeof cacheKey !== 'string' || !SAFE_CACHE_KEY_RE.test(cacheKey)) return false;
  const removedLocal = removeLocalVtonCacheEntry(cacheKey);
  bumpCloudKeyGen(cacheKey);
  const removedCloud = await deleteCloudVtonCacheEntry(cacheKey, deps?.storage ?? storage);
  return removedLocal || removedCloud;
}

/**
 * Removes all in-memory VTON cache entries belonging strictly to `ownerPrefix/`
 * so sibling prefixes (e.g. `u-1` vs `u-12`) are never affected.
 */
export function invalidateVtonCacheByOwnerPrefix(ownerPrefix) {
  const cleanPrefix = typeof ownerPrefix === 'string' ? ownerPrefix.trim() : '';
  if (!SAFE_OWNER_DIR_RE.test(cleanPrefix)) return 0;
  recordDeletedOwnerPrefix(cleanPrefix);
  const dirPrefix = `${cleanPrefix}/`;
  for (const [key, waiters] of Array.from(pendingCacheByKey.entries())) {
    if (!key.startsWith(dirPrefix)) continue;
    for (const token of Array.from(waiters)) {
      token.cancelled = true;
      if (token.settled) continue;
      token.settled = true;
      removePendingTokenFromKeys(token);
      token.resolve(false);
    }
  }
  for (const [key, state] of cloudKeyStates) {
    if (key.startsWith(dirPrefix)) {
      state.gen += 1;
    }
  }
  let removed = 0;
  for (const key of Array.from(memCache.keys())) {
    if (key.startsWith(dirPrefix)) {
      memCache.delete(key);
      removed += 1;
    }
  }
  return removed;
}

function countTotalCacheEntries() {
  const keys = new Set(memCache.keys());
  if (ensureDiskCacheDir()) {
    const cacheRoot = path.resolve(VTON_CACHE_DIR);
    try {
      for (const name of fs.readdirSync(cacheRoot)) {
        if (name.endsWith('.json')) {
          const baseKey = name.slice(0, -5);
          if (SAFE_CACHE_KEY_RE.test(baseKey)) {
            keys.add(baseKey);
          }
          continue;
        }
        if (!SAFE_OWNER_DIR_RE.test(name)) continue;
        const subPath = path.resolve(cacheRoot, name);
        if (!subPath.startsWith(`${cacheRoot}${path.sep}`)) continue;
        try {
          if (!fs.statSync(subPath).isDirectory()) continue;
          for (const subName of fs.readdirSync(subPath)) {
            if (!subName.endsWith('.json')) continue;
            const scopedKey = `${name}/${subName.slice(0, -5)}`;
            if (SAFE_CACHE_KEY_RE.test(scopedKey)) {
              keys.add(scopedKey);
            }
          }
        } catch {
          // ignore subdir read failure
        }
      }
    } catch {
      // ignore disk read failure
    }
  }
  return keys.size;
}

// Internal to the VTON modules (not re-exported by server/vtonService.js).
export {
  commitOrPromoteVtonCache,
  commitPendingVtonCache,
  countTotalCacheEntries,
  discardPendingVtonCache,
  getCacheEntryAsync,
  invalidateVtonCacheEntryAsync,
  registerPendingCacheWrites,
  setCacheEntry,
};

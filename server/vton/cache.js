// VTON result cache: hash keys, in-memory LRU and on-disk cache with TTL sweeps.
// Split out of server/vtonService.js (W3); server/vtonService.js re-exports the public API.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { storage } from '../db.js';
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

const SAFE_CACHE_KEY_RE = /^(combo|base)-[0-9a-f]{64}$/;

/** @type {Map<string, { cacheKey: string, kind: 'combo' | 'base', model: string, dataUrl: string, createdAt: number, lastAccessedAt: number }>} */
const memCache = new Map();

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
      !parsed.dataUrl.startsWith('data:image/')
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
      dataUrl: parsed.dataUrl,
      createdAt: parsedCreatedAt,
      lastAccessedAt: now,
    };
    setMemCacheEntry(cacheKey, entry);
    return entry;
  } catch {
    return null;
  }
}

async function getCacheEntryAsync(cacheKey) {
  const localHit = getCacheEntry(cacheKey);
  if (localHit) return localHit;
  if (!SAFE_CACHE_KEY_RE.test(cacheKey)) return null;
  if (!storage?.scratchBucket || typeof storage.getVtonCache !== 'function') {
    return null;
  }
  try {
    const rawBuf = await storage.getVtonCache(`${cacheKey}.json`);
    if (!rawBuf || rawBuf.length === 0) return null;
    const parsed = JSON.parse(rawBuf.toString('utf8'));
    if (
      !parsed ||
      typeof parsed.dataUrl !== 'string' ||
      !parsed.dataUrl.startsWith('data:image/')
    ) {
      return null;
    }
    const entry = {
      cacheKey,
      kind: parsed.kind === 'base' ? 'base' : 'combo',
      model: String(parsed.model || DEFAULT_GEMINI_VTON_MODEL),
      nativeAlpha: Boolean(parsed.nativeAlpha),
      dataUrl: parsed.dataUrl,
      createdAt: Number(parsed.createdAt) || Date.now(),
      lastAccessedAt: Date.now(),
    };
    setMemCacheEntry(cacheKey, entry);
    return entry;
  } catch {
    return null;
  }
}

function setMemCacheEntry(cacheKey, entry) {
  if (memCache.has(cacheKey)) {
    memCache.delete(cacheKey);
  }
  while (memCache.size >= MAX_MEM_CACHE) {
    const oldestKey = memCache.keys().next().value;
    if (oldestKey === undefined) break;
    memCache.delete(oldestKey);
  }
  memCache.set(cacheKey, entry);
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
    const names = fs.readdirSync(cacheRoot);
    const jsonFiles = [];

    for (const name of names) {
      const fullPath = path.resolve(cacheRoot, name);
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
      const baseKey = name.slice(0, -5);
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

function setCacheEntry(cacheKey, { kind, model, dataUrl, nativeAlpha = false }) {
  if (!SAFE_CACHE_KEY_RE.test(cacheKey)) return;
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) return;

  const now = Date.now();
  const entry = {
    cacheKey,
    kind: kind === 'base' ? 'base' : 'combo',
    model: String(model || DEFAULT_GEMINI_VTON_MODEL),
    nativeAlpha: Boolean(nativeAlpha),
    dataUrl,
    createdAt: now,
    lastAccessedAt: now,
  };
  setMemCacheEntry(cacheKey, entry);

  const payload = JSON.stringify({
    cacheKey,
    kind: entry.kind,
    model: entry.model,
    nativeAlpha: entry.nativeAlpha,
    createdAt: entry.createdAt,
    dataUrl: entry.dataUrl,
  });

  if (storage?.scratchBucket && typeof storage.putVtonCache === 'function') {
    void storage
      .putVtonCache(`${cacheKey}.json`, Buffer.from(payload, 'utf8'), 'application/json')
      .catch(() => {
        // Best-effort GCS scratch write; RAM/disk cache still active
      });
  }

  if (!ensureDiskCacheDir()) return;
  const cacheRoot = path.resolve(VTON_CACHE_DIR);
  const targetPath = path.resolve(cacheRoot, `${cacheKey}.json`);
  if (!targetPath.startsWith(`${cacheRoot}${path.sep}`)) return;

  const tmpPath = path.resolve(
    cacheRoot,
    `${cacheKey}.${process.pid}.${crypto.randomUUID()}.tmp`
  );
  if (!tmpPath.startsWith(`${cacheRoot}${path.sep}`)) return;

  try {
    fs.writeFileSync(tmpPath, payload, 'utf8');
    fs.renameSync(tmpPath, targetPath);
    sweepDiskCache();
  } catch {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore tmp cleanup failure
    }
  }
}

export function invalidateVtonCacheEntry(cacheKey) {
  if (typeof cacheKey !== 'string' || !SAFE_CACHE_KEY_RE.test(cacheKey)) return false;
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

function countTotalCacheEntries() {
  const keys = new Set(memCache.keys());
  if (ensureDiskCacheDir()) {
    try {
      for (const name of fs.readdirSync(VTON_CACHE_DIR)) {
        if (name.endsWith('.json')) {
          const baseKey = name.slice(0, -5);
          if (SAFE_CACHE_KEY_RE.test(baseKey)) {
            keys.add(baseKey);
          }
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
  countTotalCacheEntries,
  getCacheEntryAsync,
  setCacheEntry,
};

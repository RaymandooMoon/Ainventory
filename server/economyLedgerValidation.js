/**
 * server/economyLedgerValidation.js
 * ---------------------------------------------------------------------------
 * Pure sanitizers, server-clock eventDate window checks, and strict per-tx
 * inventory/prism/balance invariants for the server-authoritative economy ledger.
 */

import {
  computeAttendanceStreakFromDates,
  isValidEconomyDateKey,
  normalizeAttendanceDates,
  shiftDateKeyDays,
} from '../src/shared/economyAttendance.js';

export const ECONOMY_SINGLE_DRAW_COST_I = 10;
export const ECONOMY_MULTI_DRAW_COUNT = 10;
export const ECONOMY_MULTI_DRAW_COST_I = 90;
export const DEFAULT_ECONOMY_BACKGROUND_ID = 'c_atelier_plaster';
export const GUARANTEED_PRISM_TIERS = ['B', 'A', 'S'];
export const MAX_I_BALANCE = 1_000_000;
export const MAX_STACK_OR_PRISM = 100_000;
export const MAX_UNSYNCED_GUEST_SEED_I = 1_000;
export const MAX_UNSYNCED_GUEST_SEED_PRISM = 10;

const SAFE_COUNT_KEY_RE = /^[a-z0-9_-]{1,64}$/i;
const SAFE_TX_ID_RE = /^[a-zA-Z0-9:._-]{3,120}$/;
const FORBIDDEN_MAP_KEYS = new Set(['__proto__', 'constructor', 'prototype', 'tostring', 'valueof']);

/**
 * @param {number} status
 * @param {string} code
 * @param {string} message
 * @param {Record<string, unknown> | null} [state]
 */
export function createEconomyError(status, code, message, state = null) {
  const err = /** @type {Error & { status?: number; code?: string; state?: Record<string, unknown> | null }} */ (
    new Error(message)
  );
  err.status = status;
  err.code = code;
  if (state) err.state = state;
  return err;
}

export function isUniqueConstraintError(err) {
  const code = String(err?.code || '');
  const msg = String(err?.message || '');
  return (
    code === '23505' ||
    code === 'SQLITE_CONSTRAINT_UNIQUE' ||
    code === 'SQLITE_CONSTRAINT_PRIMARYKEY' ||
    /UNIQUE constraint failed|duplicate key value violates unique constraint/i.test(msg)
  );
}

export function safeParseStringArray(raw) {
  if (Array.isArray(raw)) {
    return Array.from(new Set(raw.map((v) => String(v || '').trim()).filter(Boolean)));
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return Array.from(new Set(parsed.map((v) => String(v || '').trim()).filter(Boolean)));
      }
    } catch {
      // ignore malformed JSON
    }
  }
  return [];
}

export function safeParseCountMap(raw) {
  let source = null;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    source = raw;
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        source = parsed;
      }
    } catch {
      // ignore malformed JSON
    }
  }
  if (!source) return {};
  const out = Object.create(null);
  let keys = 0;
  for (const [k, v] of Object.entries(source)) {
    if (keys >= 200) break;
    const cleanKey = String(k || '').trim();
    if (!cleanKey || !SAFE_COUNT_KEY_RE.test(cleanKey)) continue;
    if (FORBIDDEN_MAP_KEYS.has(cleanKey.toLowerCase())) continue;
    const num = Number(v);
    if (!Number.isFinite(num)) continue;
    out[cleanKey] = Math.max(0, Math.min(MAX_STACK_OR_PRISM, Math.floor(num)));
    keys += 1;
  }
  return { ...out };
}

export function safeParsePrismMap(raw) {
  let source = null;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    source = raw;
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        source = parsed;
      }
    } catch {
      // ignore malformed JSON
    }
  }
  const toCount = (v) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(0, Math.min(MAX_STACK_OR_PRISM, Math.floor(n))) : 0;
  };
  return {
    B: toCount(source?.B),
    A: toCount(source?.A),
    S: toCount(source?.S),
  };
}

export function clampBalance(raw) {
  const num = Number(raw);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(MAX_I_BALANCE, Math.round(num)));
}

export function sanitizeFreeDrawDate(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return isValidEconomyDateKey(trimmed) ? trimmed : null;
}

export function sanitizeTxId(rawTxId, fallback) {
  const candidate = typeof rawTxId === 'string' ? rawTxId.trim() : '';
  if (candidate && SAFE_TX_ID_RE.test(candidate)) return candidate;
  return fallback;
}

export function parseOptionalVersion(raw) {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const num = Number(raw);
  if (!Number.isInteger(num) || num < 0) return NaN;
  return num;
}

/**
 * Enforces that a client-supplied local calendar date lies within [-1, +1] days
 * of current server UTC date (covers all UTC-12..UTC+14 user timezones while
 * blocking historical/future date farming).
 */
export function assertEventDateWithinServerWindow(eventDate, nowDate = new Date(), current = null) {
  if (!isValidEconomyDateKey(eventDate)) {
    throw createEconomyError(400, 'INVALID_EVENT_DATE', '유효한 날짜(YYYY-MM-DD)가 필요합니다.', current);
  }
  const serverUtcToday = nowDate.toISOString().slice(0, 10);
  const minDate = shiftDateKeyDays(serverUtcToday, -1);
  const maxDate = shiftDateKeyDays(serverUtcToday, 1);
  if (eventDate < minDate || eventDate > maxDate) {
    throw createEconomyError(
      400,
      'EVENT_DATE_OUT_OF_RANGE',
      '서버 기준 허용 날짜 범위(±1일)를 벗어난 요청입니다.',
      current
    );
  }
}

export function buildInitialSeedState(payload = {}) {
  const attendanceDates = normalizeAttendanceDates(
    safeParseStringArray(payload.attendanceDates ?? payload.attendance_dates)
  );
  const ownedBackgroundIds = safeParseStringArray(
    payload.ownedBackgroundIds ?? payload.owned_backgrounds ?? payload.unlockedIds
  ).slice(0, 200);
  const hasCounts =
    payload.ownedCounts !== undefined || payload.owned_background_counts !== undefined;
  const ownedCounts = hasCounts
    ? safeParseCountMap(payload.ownedCounts ?? payload.owned_background_counts)
    : Object.fromEntries(ownedBackgroundIds.map((id) => [id, 1]));
  const rawPrisms = safeParsePrismMap(payload.guaranteedPrisms ?? payload.guaranteed_prisms);
  const guaranteedPrisms = {
    B: Math.min(MAX_UNSYNCED_GUEST_SEED_PRISM, rawPrisms.B),
    A: Math.min(MAX_UNSYNCED_GUEST_SEED_PRISM, rawPrisms.A),
    S: Math.min(MAX_UNSYNCED_GUEST_SEED_PRISM, rawPrisms.S),
  };
  const freeDrawDate = sanitizeFreeDrawDate(payload.freeDrawDate ?? payload.lastFreeDrawDate);
  const iBalance = Math.min(MAX_UNSYNCED_GUEST_SEED_I, clampBalance(payload.iBalance ?? payload.i_balance ?? 0));

  return {
    iBalance,
    attendanceDates,
    attendanceStreak: computeAttendanceStreakFromDates(attendanceDates),
    ownedBackgroundIds:
      ownedBackgroundIds.length > 0 ? ownedBackgroundIds : [DEFAULT_ECONOMY_BACKGROUND_ID],
    ownedCounts:
      Object.keys(ownedCounts).length > 0 ? ownedCounts : { [DEFAULT_ECONOMY_BACKGROUND_ID]: 1 },
    guaranteedPrisms,
    freeDrawDate,
  };
}

export function resolveSpendOrDrawSpec(txType, txInput, current, nowDate = new Date()) {
  if (txType === 'gacha_draw') {
    const usedFreeDraw = Boolean(txInput.usedFreeDraw);
    if (!usedFreeDraw) {
      return {
        costI: ECONOMY_SINGLE_DRAW_COST_I,
        nextFreeDrawDate: current.freeDrawDate,
        maxCraftedPrisms: 1,
        maxNewItems: 1,
        consumedPrismTier: null,
      };
    }
    const eventDate = sanitizeFreeDrawDate(txInput.eventDate ?? txInput.freeDrawDate);
    assertEventDateWithinServerWindow(eventDate || '', nowDate, current);
    if (current.freeDrawDate && eventDate && eventDate <= current.freeDrawDate) {
      throw createEconomyError(409, 'FREE_DRAW_ALREADY_USED', '오늘 무료 뽑기를 이미 사용했습니다.', current);
    }
    return {
      costI: 0,
      nextFreeDrawDate: eventDate,
      maxCraftedPrisms: 1,
      maxNewItems: 1,
      consumedPrismTier: null,
    };
  }
  if (txType === 'gacha_multi_draw') {
    const drawCount = Math.max(
      1,
      Math.min(ECONOMY_MULTI_DRAW_COUNT, Math.floor(Number(txInput.drawCount) || ECONOMY_MULTI_DRAW_COUNT))
    );
    const costI =
      drawCount === ECONOMY_MULTI_DRAW_COUNT
        ? ECONOMY_MULTI_DRAW_COST_I
        : drawCount * ECONOMY_SINGLE_DRAW_COST_I;
    return {
      costI,
      nextFreeDrawDate: current.freeDrawDate,
      maxCraftedPrisms: drawCount,
      maxNewItems: drawCount,
      consumedPrismTier: null,
    };
  }
  if (txType === 'prism_draw') {
    const tier = String(txInput.prismTier || '').trim().toUpperCase();
    if (!GUARANTEED_PRISM_TIERS.includes(tier)) {
      throw createEconomyError(400, 'INVALID_PRISM_TIER', '유효한 프리즘 등급(B/A/S)이 필요합니다.', current);
    }
    return {
      costI: 0,
      nextFreeDrawDate: current.freeDrawDate,
      maxCraftedPrisms: 1,
      maxNewItems: 1,
      consumedPrismTier: tier,
    };
  }
  const amountI = Math.floor(Number(txInput.amountI ?? Math.abs(Number(txInput.deltaI) || 0)));
  if (!Number.isFinite(amountI) || amountI <= 0 || amountI > MAX_I_BALANCE) {
    throw createEconomyError(400, 'INVALID_SPEND_AMOUNT', '유효한 차감 금액이 필요합니다.', current);
  }
  return {
    costI: amountI,
    nextFreeDrawDate: current.freeDrawDate,
    maxCraftedPrisms: 0,
    maxNewItems: 0,
    consumedPrismTier: null,
  };
}

function validatePrismDeltaForTx(current, nextPrisms, maxCraftedPrisms, consumedPrismTier) {
  if (consumedPrismTier) {
    if ((current.guaranteedPrisms[consumedPrismTier] || 0) < 1) {
      throw createEconomyError(409, 'INSUFFICIENT_PRISM', '보유한 확정 프리즘이 부족합니다.', current);
    }
    const craftedTarget = consumedPrismTier === 'B' ? 'A' : 'S';
    for (const tier of GUARANTEED_PRISM_TIERS) {
      const delta = (nextPrisms[tier] || 0) - (current.guaranteedPrisms[tier] || 0);
      if (tier !== consumedPrismTier && tier !== craftedTarget && delta !== 0) {
        throw createEconomyError(409, 'INVALID_PRISM_DELTA', '허용되지 않은 프리즘 등급 변경입니다.', current);
      }
    }
    if (consumedPrismTier === 'S') {
      const sDelta = (nextPrisms.S || 0) - (current.guaranteedPrisms.S || 0);
      if (sDelta !== -1 && sDelta !== 0) {
        throw createEconomyError(409, 'INVALID_PRISM_DELTA', 'S 프리즘 차감 수량이 유효하지 않습니다.', current);
      }
    } else {
      const consumedDelta = (nextPrisms[consumedPrismTier] || 0) - (current.guaranteedPrisms[consumedPrismTier] || 0);
      const craftedDelta = (nextPrisms[craftedTarget] || 0) - (current.guaranteedPrisms[craftedTarget] || 0);
      if (consumedDelta !== -1 || (craftedDelta !== 0 && craftedDelta !== 1)) {
        throw createEconomyError(409, 'INVALID_PRISM_DELTA', '확정 프리즘 차감/합성 수량이 유효하지 않습니다.', current);
      }
    }
    return;
  }

  let totalAdded = 0;
  for (const tier of GUARANTEED_PRISM_TIERS) {
    const delta = (nextPrisms[tier] || 0) - (current.guaranteedPrisms[tier] || 0);
    if (delta < 0) {
      throw createEconomyError(409, 'INVALID_PRISM_DELTA', '뽑기 거래에서 프리즘을 임의 차감할 수 없습니다.', current);
    }
    totalAdded += delta;
  }
  if (totalAdded > maxCraftedPrisms) {
    throw createEconomyError(409, 'INVALID_PRISM_DELTA', '프리즘 생성 수량이 허용 범위를 초과했습니다.', current);
  }
}

export function resolveInventoryUpdate(current, txType, txInput, spec) {
  if (txType === 'spend') {
    return {
      nextBgs: current.ownedBackgroundIds,
      nextCounts: current.ownedCounts,
      nextPrisms: current.guaranteedPrisms,
    };
  }
  const nextBgs =
    txInput.ownedBackgroundIds !== undefined || txInput.unlockedIds !== undefined
      ? safeParseStringArray(txInput.ownedBackgroundIds ?? txInput.unlockedIds).slice(0, 200)
      : current.ownedBackgroundIds;
  const nextCounts =
    txInput.ownedCounts !== undefined ? safeParseCountMap(txInput.ownedCounts) : current.ownedCounts;
  const nextPrisms =
    txInput.guaranteedPrisms !== undefined
      ? safeParsePrismMap(txInput.guaranteedPrisms)
      : current.guaranteedPrisms;

  validatePrismDeltaForTx(current, nextPrisms, spec.maxCraftedPrisms, spec.consumedPrismTier);

  const curBgSet = new Set(current.ownedBackgroundIds);
  const newUnlockedCount = nextBgs.filter((id) => !curBgSet.has(id)).length;
  let positiveStackAdds = 0;
  for (const [id, val] of Object.entries(nextCounts)) {
    const prev = Object.hasOwn(current.ownedCounts, id) ? Number(current.ownedCounts[id]) || 0 : 0;
    if (val > prev) positiveStackAdds += val - prev;
  }
  if (newUnlockedCount > spec.maxNewItems || positiveStackAdds > spec.maxNewItems) {
    throw createEconomyError(
      409,
      'INVALID_INVENTORY_DELTA',
      '배경 획득/스택 증가 수량이 허용 범위를 초과했습니다.',
      current
    );
  }
  return { nextBgs, nextCounts, nextPrisms };
}

export function buildCasUpdateFields(current, payload) {
  const incomingBalance = clampBalance(payload.iBalance ?? payload.i_balance ?? current.iBalance);
  if (incomingBalance > current.iBalance) {
    throw createEconomyError(
      409,
      'ECONOMY_BALANCE_INCREASE_FORBIDDEN',
      '클라이언트 동기화로 i 재화를 임의 증가시킬 수 없습니다.',
      current
    );
  }
  const ownedBackgroundIds =
    payload.ownedBackgroundIds !== undefined ||
    payload.owned_backgrounds !== undefined ||
    payload.unlockedIds !== undefined
      ? safeParseStringArray(
          payload.ownedBackgroundIds ?? payload.owned_backgrounds ?? payload.unlockedIds
        ).slice(0, 200)
      : current.ownedBackgroundIds;
  const hasIncomingCounts =
    payload.ownedCounts !== undefined || payload.owned_background_counts !== undefined;
  const ownedCounts = hasIncomingCounts
    ? safeParseCountMap(payload.ownedCounts ?? payload.owned_background_counts)
    : current.ownedCounts;
  const hasIncomingPrisms =
    payload.guaranteedPrisms !== undefined || payload.guaranteed_prisms !== undefined;
  const guaranteedPrisms = hasIncomingPrisms
    ? safeParsePrismMap(payload.guaranteedPrisms ?? payload.guaranteed_prisms)
    : current.guaranteedPrisms;

  for (const tier of GUARANTEED_PRISM_TIERS) {
    if ((guaranteedPrisms[tier] || 0) > (current.guaranteedPrisms[tier] || 0)) {
      throw createEconomyError(
        409,
        'ECONOMY_PRISM_INCREASE_FORBIDDEN',
        '클라이언트 동기화로 확정 프리즘을 임의 증가시킬 수 없습니다.',
        current
      );
    }
  }
  const rawFreeDraw = sanitizeFreeDrawDate(payload.freeDrawDate ?? payload.lastFreeDrawDate);
  const freeDrawDate =
    rawFreeDraw && current.freeDrawDate
      ? rawFreeDraw >= current.freeDrawDate
        ? rawFreeDraw
        : current.freeDrawDate
      : rawFreeDraw || current.freeDrawDate || null;

  return {
    iBalance: incomingBalance,
    attendanceDates: current.attendanceDates,
    attendanceStreak: computeAttendanceStreakFromDates(current.attendanceDates),
    ownedBackgroundIds,
    ownedCounts,
    guaranteedPrisms,
    freeDrawDate,
  };
}

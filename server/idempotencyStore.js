/**
 * server/idempotencyStore.js
 * ---------------------------------------------------------------------------
 * DB-backed per-(user_id, mutation_id) idempotency store for write mutations
 * (`POST /calendar`, `/outfits`, `/garments`, `/garments/:id/wear`, `/packing-lists`).
 * Ensures retries, multi-tab replays, and concurrent duplicate POSTs apply at
 * most once while allowing distinct intentional actions on the same day.
 *
 * Compatible with SQLite (`node:sqlite` / `sql.js`) and PostgreSQL 16.
 * Autonomous runner policy: BLOCKED.
 */

import crypto from 'node:crypto';

const initializedDbs = new WeakSet();
const SAFE_MUTATION_ID_RE = /^[A-Za-z0-9_.:-]{8,128}$/;
const POLL_INTERVAL_MS = 25;
const MAX_POLL_ATTEMPTS = 80;
const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

function canonicalizeValue(value, isTopLevel = false) {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item, false));
  }
  if (typeof value === 'object') {
    const sorted = {};
    for (const key of Object.keys(value).sort()) {
      if (isTopLevel && key === 'client_mutation_id') continue;
      if (value[key] === undefined) continue;
      sorted[key] = canonicalizeValue(value[key], false);
    }
    return sorted;
  }
  return value;
}

export function computeIdempotencyRequestHash(body) {
  const normalized = body && typeof body === 'object' ? canonicalizeValue(body, true) : {};
  return crypto.createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
}

export async function ensureIdempotencyTable(db) {
  if (!db || typeof db.exec !== 'function') return;
  await db.exec(`
    CREATE TABLE IF NOT EXISTS api_idempotency_keys (
      user_id INTEGER NOT NULL,
      mutation_id TEXT NOT NULL,
      route_key TEXT NOT NULL,
      request_hash TEXT NOT NULL DEFAULT '',
      reservation_token TEXT,
      status_code INTEGER NOT NULL DEFAULT 0,
      response_json TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (user_id, mutation_id)
    )
  `);
  try {
    await db.exec(
      "ALTER TABLE api_idempotency_keys ADD COLUMN request_hash TEXT NOT NULL DEFAULT ''"
    );
  } catch {
    // Column already exists
  }
  try {
    await db.exec(
      'ALTER TABLE api_idempotency_keys ADD COLUMN reservation_token TEXT'
    );
  } catch {
    // Column already exists
  }
  await db.exec(`
    CREATE INDEX IF NOT EXISTS idx_api_idempotency_created_at
      ON api_idempotency_keys (created_at)
  `);
  initializedDbs.add(db);
}

async function ensureLazy(db) {
  if (db && typeof db === 'object' && initializedDbs.has(db)) return;
  await ensureIdempotencyTable(db);
}

export function extractClientMutationId(req) {
  const fromHeader = req?.headers?.['x-idempotency-key'] ?? req?.headers?.['X-Idempotency-Key'];
  const raw = String(fromHeader || req?.body?.client_mutation_id || '').trim();
  if (!raw || !SAFE_MUTATION_ID_RE.test(raw)) return null;
  return raw;
}

function isUniqueConstraintViolation(err) {
  const code = String(err?.code || '');
  const msg = String(err?.message || '');
  return (
    code === '23505' ||
    code === 'SQLITE_CONSTRAINT_PRIMARYKEY' ||
    code === 'SQLITE_CONSTRAINT_UNIQUE' ||
    /unique constraint failed|duplicate key value/i.test(msg)
  );
}

function hasIdempotencyMismatch(row, routeKey, requestHash) {
  if (!row) return null;
  if (row.route_key && row.route_key !== routeKey) {
    return {
      ok: false,
      code: 'IDEMPOTENCY_KEY_CONFLICT',
      error: '동일한 요청 ID가 다른 API 경로에 이미 사용되었습니다.',
      errorEn: 'This idempotency key was already used for a different API route.',
    };
  }
  if (row.request_hash && requestHash && row.request_hash !== requestHash) {
    return {
      ok: false,
      code: 'IDEMPOTENCY_PAYLOAD_MISMATCH',
      error: '동일한 요청 ID가 다른 내용의 요청에 이미 사용되었습니다.',
      errorEn: 'This idempotency key was already used with a different request payload.',
    };
  }
  return null;
}

async function waitForCompletedReservation(db, userId, mutationId, routeKey, requestHash) {
  for (let attempt = 0; attempt < MAX_POLL_ATTEMPTS; attempt += 1) {
    const row = await db
      .prepare(
        'SELECT route_key, request_hash, status_code, response_json FROM api_idempotency_keys WHERE user_id = ? AND mutation_id = ?'
      )
      .get(userId, mutationId);
    if (!row) return null;
    if (hasIdempotencyMismatch(row, routeKey, requestHash)) return row;
    if (Number(row.status_code) > 0) return row;
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }
  return { status_code: 0 };
}

async function pruneExpiredKeysBestEffort(db) {
  if (Math.random() > 0.02) return;
  try {
    const cutoffIso = new Date(Date.now() - RETENTION_MS).toISOString();
    await db.prepare('DELETE FROM api_idempotency_keys WHERE created_at < ?').run(cutoffIso);
  } catch {
    // Non-critical background prune
  }
}

/**
 * @typedef {{
 *   allowed: boolean,
 *   status?: number,
 *   body?: Record<string, unknown>,
 * }} IdempotencyReplayVerdict
 * @typedef {{
 *   checkReplayAccess?: (ctx: { req: any, body: any, statusCode: number }) => Promise<IdempotencyReplayVerdict | boolean> | IdempotencyReplayVerdict | boolean,
 *   allowUncheckedReplayReason?: string,
 * }} IdempotencyReplayOptions
 */

/**
 * Checks whether a stored 2xx response may be replayed to the caller.
 * Routes must supply `checkReplayAccess` or an explicit `allowUncheckedReplayReason`
 * explaining why the stored body contains no personal data; otherwise replay fails closed.
 *
 * @param {any} req
 * @param {any} res
 * @param {any} row
 * @param {string} routeKey
 * @param {string} requestHash
 * @param {IdempotencyReplayOptions} [replayOptions]
 */
async function replayStoredResponse(req, res, row, routeKey, requestHash, replayOptions = {}) {
  const mismatch = hasIdempotencyMismatch(row, routeKey, requestHash);
  if (mismatch) {
    return res.status(409).json(mismatch);
  }
  const statusCode = Number(row.status_code) || 200;
  let parsed = {};
  try {
    parsed = row.response_json ? JSON.parse(String(row.response_json)) : {};
  } catch {
    parsed = { ok: true };
  }
  const checkReplayAccess =
    typeof replayOptions?.checkReplayAccess === 'function'
      ? replayOptions.checkReplayAccess
      : null;
  const allowUncheckedReason =
    typeof replayOptions?.allowUncheckedReplayReason === 'string'
      ? replayOptions.allowUncheckedReplayReason.trim()
      : '';
  if (checkReplayAccess) {
    const verdict = await checkReplayAccess({ req, body: parsed, statusCode });
    if (verdict === false) {
      return res.status(403).json({
        ok: false,
        code: 'IDEMPOTENCY_REPLAY_FORBIDDEN',
        error: '이 항목에 접근할 수 없어요.',
        errorEn: 'You no longer have access to this resource.',
      });
    }
    if (verdict && typeof verdict === 'object' && verdict.allowed === false) {
      return res.status(Number(verdict.status) || 403).json(
        verdict.body || {
          ok: false,
          code: 'IDEMPOTENCY_REPLAY_FORBIDDEN',
          error: '이 항목에 접근할 수 없어요.',
          errorEn: 'You no longer have access to this resource.',
        }
      );
    }
  } else if (!allowUncheckedReason) {
    return res.status(403).json({
      ok: false,
      code: 'IDEMPOTENCY_REPLAY_FORBIDDEN',
      error: '저장된 응답의 접근 권한을 확인할 수 없어요.',
      errorEn: 'Cannot verify access to the stored response.',
    });
  }
  res.setHeader('X-Idempotent-Replay', 'true');
  return res.status(statusCode).json(parsed);
}

const STALE_PENDING_RESERVATION_MS = 60_000;

const MAX_STORED_RESPONSE_BYTES = 64_000;

async function deleteReservation(db, userId, mutationId, reservationToken, requestHash) {
  if (!reservationToken || typeof reservationToken !== 'string' || typeof requestHash !== 'string') {
    return;
  }
  await db
    .prepare(
      'DELETE FROM api_idempotency_keys WHERE user_id = ? AND mutation_id = ? AND status_code = 0 AND reservation_token = ? AND request_hash = ?'
    )
    .run(userId, mutationId, reservationToken, requestHash);
}

function serializeIdempotentBody(body) {
  const full = JSON.stringify(body ?? {});
  if (full.length <= MAX_STORED_RESPONSE_BYTES) return full;
  const obj = body && typeof body === 'object' ? body : {};
  const compact = {
    ok: obj.ok ?? true,
    ...(obj.id !== undefined ? { id: obj.id } : {}),
    ...(obj.status !== undefined ? { status: obj.status } : {}),
    ...(obj.garment?.id !== undefined ? { garment: { id: obj.garment.id } } : {}),
    ...(obj.outfit?.id !== undefined ? { outfit: { id: obj.outfit.id } } : {}),
    ...(obj.list?.id !== undefined ? { list: { id: obj.list.id } } : {}),
    truncated: true,
  };
  return JSON.stringify(compact);
}

export async function persistIdempotentResponseInTx(
  txDb,
  { userId, mutationId, reservationToken, requestHash, statusCode, body }
) {
  if (!reservationToken || typeof reservationToken !== 'string' || typeof requestHash !== 'string') {
    throw Object.assign(new Error('Idempotency reservation could not be committed'), {
      code: 'IDEMPOTENCY_COMMIT_FAILED',
    });
  }
  const serialized = serializeIdempotentBody(body);
  const res = await txDb
    .prepare(
      'UPDATE api_idempotency_keys SET status_code = ?, response_json = ? WHERE user_id = ? AND mutation_id = ? AND status_code = 0 AND reservation_token = ? AND request_hash = ?'
    )
    .run(statusCode, serialized, userId, mutationId, reservationToken, requestHash);
  if (!res || Number(res.changes ?? 0) < 1) {
    throw Object.assign(new Error('Idempotency reservation could not be committed'), {
      code: 'IDEMPOTENCY_COMMIT_FAILED',
    });
  }
}

async function persistCompletedResponse(
  db,
  userId,
  mutationId,
  reservationToken,
  requestHash,
  statusCode,
  body
) {
  if (!reservationToken || typeof reservationToken !== 'string' || typeof requestHash !== 'string') {
    return;
  }
  const serialized = serializeIdempotentBody(body);
  await db
    .prepare(
      'UPDATE api_idempotency_keys SET status_code = ?, response_json = ? WHERE user_id = ? AND mutation_id = ? AND status_code = 0 AND reservation_token = ? AND request_hash = ?'
    )
    .run(statusCode, serialized, userId, mutationId, reservationToken, requestHash);
}

async function tryReserveMutation(db, userId, mutationId, routeKey, requestHash) {
  const reservationToken = crypto.randomUUID();
  const nowIso = new Date().toISOString();
  try {
    await db
      .prepare(
        `INSERT INTO api_idempotency_keys (user_id, mutation_id, route_key, request_hash, reservation_token, status_code, response_json, created_at)
         VALUES (?, ?, ?, ?, ?, 0, '', ?)`
      )
      .run(userId, mutationId, routeKey, requestHash, reservationToken, nowIso);
    return reservationToken;
  } catch (err) {
    if (isUniqueConstraintViolation(err)) return null;
    throw err;
  }
}

async function acquireOrReplayReservation(
  db,
  { userId, mutationId, routeKey, requestHash, req, res, replayOptions = {}, attempt = 0 }
) {
  const reservationToken = await tryReserveMutation(db, userId, mutationId, routeKey, requestHash);
  if (reservationToken) {
    return { acquired: true, reservationToken };
  }
  const existing = await waitForCompletedReservation(db, userId, mutationId, routeKey, requestHash);
  const mismatch = hasIdempotencyMismatch(existing, routeKey, requestHash);
  if (mismatch) {
    res.status(409).json(mismatch);
    return { acquired: false };
  }
  if (existing && Number(existing.status_code) > 0) {
    await replayStoredResponse(req, res, existing, routeKey, requestHash, replayOptions);
    return { acquired: false };
  }
  if (!existing && attempt < 1) {
    return acquireOrReplayReservation(db, {
      userId,
      mutationId,
      routeKey,
      requestHash,
      req,
      res,
      replayOptions,
      attempt: attempt + 1,
    });
  }
  if (existing && attempt < 1) {
    const staleRow = await db
      .prepare(
        'SELECT created_at, reservation_token FROM api_idempotency_keys WHERE user_id = ? AND mutation_id = ? AND status_code = 0'
      )
      .get(userId, mutationId);
    const createdMs = staleRow?.created_at ? Date.parse(String(staleRow.created_at)) : NaN;
    if (Number.isFinite(createdMs) && Date.now() - createdMs > STALE_PENDING_RESERVATION_MS) {
      if (staleRow.reservation_token !== null && staleRow.reservation_token !== undefined) {
        await db
          .prepare(
            'DELETE FROM api_idempotency_keys WHERE user_id = ? AND mutation_id = ? AND status_code = 0 AND created_at = ? AND reservation_token = ?'
          )
          .run(userId, mutationId, staleRow.created_at, staleRow.reservation_token)
          .catch(() => {});
      } else {
        await db
          .prepare(
            'DELETE FROM api_idempotency_keys WHERE user_id = ? AND mutation_id = ? AND status_code = 0 AND created_at = ? AND reservation_token IS NULL'
          )
          .run(userId, mutationId, staleRow.created_at)
          .catch(() => {});
      }
      return acquireOrReplayReservation(db, {
        userId,
        mutationId,
        routeKey,
        requestHash,
        req,
        res,
        replayOptions,
        attempt: attempt + 1,
      });
    }
  }
  res.status(409).json({
    ok: false,
    code: 'IDEMPOTENCY_IN_PROGRESS',
    error: '동일한 요청을 처리 중입니다. 잠시 후 다시 확인해 주세요.',
    errorEn: 'This request is already being processed. Please try again shortly.',
  });
  return { acquired: false };
}

/**
 * Wraps an Express route handler with per-(user_id, mutation_id) idempotency.
 * `execute()` returns `{ status: number, body: Record<string, unknown> }`.
 */
export async function runIdempotentMutation(
  db,
  { req, res, routeKey, execute, checkReplayAccess = undefined, allowUncheckedReplayReason = undefined }
) {
  const mutationId = extractClientMutationId(req);
  const userId = Number(req?.user?.id || 0);
  if (!mutationId || !Number.isInteger(userId) || userId <= 0) {
    const direct = await execute();
    return res.status(direct.status).json(direct.body);
  }
  const requestHash = computeIdempotencyRequestHash(req?.body);
  await ensureLazy(db);
  void pruneExpiredKeysBestEffort(db);
  const claim = await acquireOrReplayReservation(db, {
    userId,
    mutationId,
    routeKey,
    requestHash,
    req,
    res,
    replayOptions: { checkReplayAccess, allowUncheckedReplayReason },
  });
  if (!claim.acquired) return res;

  try {
    const result = await execute();
    if (result.status >= 200 && result.status < 300) {
      await persistCompletedResponse(
        db,
        userId,
        mutationId,
        claim.reservationToken,
        requestHash,
        result.status,
        result.body
      );
    } else {
      await deleteReservation(db, userId, mutationId, claim.reservationToken, requestHash).catch(
        () => {}
      );
    }
    return res.status(result.status).json(result.body);
  } catch (err) {
    await deleteReservation(db, userId, mutationId, claim.reservationToken, requestHash).catch(
      () => {}
    );
    throw err;
  }
}

/**
 * Express middleware that enforces per-(user_id, mutation_id) idempotency on
 * write POST endpoints. Persists only 2xx responses and releases reservations
 * on non-2xx responses or handler errors so transient failures stay retryable.
 * Route handlers may persist inside their DB transaction via `persistIdempotentResponseInTx`
 * and mark `req.idempotency.persistedInTx = true` after commit.
 */
/**
 * @param {any} db
 * @param {string | ((req: any) => string)} routeKeyOrFn
 * @param {IdempotencyReplayOptions} [options]
 */
export function createIdempotencyMiddleware(db, routeKeyOrFn, options = {}) {
  return async function idempotencyMiddleware(req, res, next) {
    const mutationId = extractClientMutationId(req);
    const userId = Number(req?.user?.id || 0);
    if (!mutationId || !Number.isInteger(userId) || userId <= 0) {
      return next();
    }
    const routeKey = typeof routeKeyOrFn === 'function' ? String(routeKeyOrFn(req)) : String(routeKeyOrFn);
    const requestHash = computeIdempotencyRequestHash(req?.body);
    await ensureLazy(db);
    void pruneExpiredKeysBestEffort(db);
    const claim = await acquireOrReplayReservation(db, {
      userId,
      mutationId,
      routeKey,
      requestHash,
      req,
      res,
      replayOptions: options,
    });
    if (!claim.acquired) return undefined;

    const idempotencyCtx = {
      userId,
      mutationId,
      routeKey,
      requestHash,
      reservationToken: claim.reservationToken,
      persistedInTx: false,
      preserveReservation: false,
    };
    req.idempotency = idempotencyCtx;

    let finalized = false;
    const origJson = res.json.bind(res);
    res.json = function interceptedIdempotentJson(body) {
      if (finalized) return origJson(body);
      finalized = true;
      res.json = origJson;
      const statusCode = Number(res.statusCode) || 200;
      if (idempotencyCtx.persistedInTx && statusCode >= 200 && statusCode < 300) {
        if (!res.headersSent && !res.writableEnded) origJson(body);
        return res;
      }
      if (idempotencyCtx.preserveReservation && !(statusCode >= 200 && statusCode < 300)) {
        if (!res.headersSent && !res.writableEnded) origJson(body);
        return res;
      }
      const settle =
        statusCode >= 200 && statusCode < 300
          ? persistCompletedResponse(
              db,
              userId,
              mutationId,
              claim.reservationToken,
              requestHash,
              statusCode,
              body
            )
          : deleteReservation(db, userId, mutationId, claim.reservationToken, requestHash);
      settle
        .catch(() =>
          deleteReservation(db, userId, mutationId, claim.reservationToken, requestHash).catch(
            () => {}
          )
        )
        .finally(() => {
          if (!res.headersSent && !res.writableEnded) origJson(body);
        });
      return res;
    };
    res.once('finish', () => {
      if (!finalized) {
        finalized = true;
        if (!idempotencyCtx.persistedInTx && !idempotencyCtx.preserveReservation) {
          void deleteReservation(db, userId, mutationId, claim.reservationToken, requestHash).catch(
            () => {}
          );
        }
      }
    });
    return next();
  };
}

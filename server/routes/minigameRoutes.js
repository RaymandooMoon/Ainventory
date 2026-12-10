/**
 * server/routes/minigameRoutes.js
 * ---------------------------------------------------------------------------
 * Global Top 5 Hall of Fame leaderboard endpoints for APPLE 10 (`/minigame`).
 * Supports Classic and Fever modes separately, enforces >100 score threshold,
 * parameterized SQLite/PostgreSQL queries, strict input sanitization, and IP rate limits.
 */

import crypto from 'node:crypto';
import db from '../db.js';

export const MINIGAME_LEADERBOARD_MIN_SCORE = 101;
export const MINIGAME_LEADERBOARD_MAX_SCORE = 9999;
export const MINIGAME_LEADERBOARD_TOP_LIMIT = 5;
const MAX_LEADERBOARD_SUBMISSIONS_PER_WINDOW = 25;

const ALLOWED_MODES = new Set(['classic', 'fever']);

export async function ensureMinigameLeaderboardTable(database = db) {
  await database.exec(`
    CREATE TABLE IF NOT EXISTS minigame_leaderboard (
      id TEXT PRIMARY KEY,
      mode TEXT NOT NULL,
      player_name TEXT NOT NULL,
      score INTEGER NOT NULL,
      max_combo INTEGER NOT NULL DEFAULT 0,
      all_clear INTEGER NOT NULL DEFAULT 0,
      clear_time_ms INTEGER,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_minigame_leaderboard_mode_score
      ON minigame_leaderboard (mode, score DESC, created_at ASC);
  `);
}

export function sanitizeLeaderboardName(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001F\u007F<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 16);
}

function mapRow(row) {
  return {
    id: String(row.id),
    mode: row.mode === 'fever' ? 'fever' : 'classic',
    playerName: String(row.player_name || ''),
    score: Number(row.score || 0),
    maxCombo: Number(row.max_combo || 0),
    allClear: Number(row.all_clear || 0) === 1,
    clearTimeMs:
      row.clear_time_ms === null || row.clear_time_ms === undefined
        ? null
        : Number(row.clear_time_ms),
    createdAt: String(row.created_at || ''),
    source: 'online',
  };
}

async function fetchTopEntriesByMode(mode, limit = MINIGAME_LEADERBOARD_TOP_LIMIT) {
  const rows = await db
    .prepare(
      `SELECT id, mode, player_name, score, max_combo, all_clear, clear_time_ms, created_at
         FROM minigame_leaderboard
        WHERE mode = ? AND score >= ?
        ORDER BY score DESC, all_clear DESC, COALESCE(clear_time_ms, 999999999) ASC, created_at ASC
        LIMIT ?`
    )
    .all(mode, MINIGAME_LEADERBOARD_MIN_SCORE, limit);
  return Array.isArray(rows) ? rows.map(mapRow) : [];
}

/**
 * @param {import('express').Router} router
 * @param {{ checkRateLimit?: Function }} deps
 */
export function registerMinigameRoutes(router, deps = {}) {
  const checkRateLimit = typeof deps.checkRateLimit === 'function' ? deps.checkRateLimit : null;

  router.get('/minigame/leaderboard', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const [classic, fever] = await Promise.all([
        fetchTopEntriesByMode('classic'),
        fetchTopEntriesByMode('fever'),
      ]);
      return res.json({
        ok: true,
        minScore: MINIGAME_LEADERBOARD_MIN_SCORE,
        limit: MINIGAME_LEADERBOARD_TOP_LIMIT,
        classic,
        fever,
      });
    } catch (err) {
      console.error('[minigameRoutes] GET /minigame/leaderboard failed:', err?.message || err);
      return res.status(500).json({ ok: false, error: '명예의 전당을 불러오지 못했습니다.' });
    }
  });

  router.post('/minigame/leaderboard', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');

    if (checkRateLimit) {
      const clientIp = String(req.ip || req.socket?.remoteAddress || 'unknown').slice(0, 64);
      const rate = checkRateLimit(
        `minigame:lb:${clientIp}`,
        MAX_LEADERBOARD_SUBMISSIONS_PER_WINDOW
      );
      if (!rate.allowed) {
        res.setHeader('Retry-After', String(rate.retryAfterSec));
        return res.status(429).json({
          ok: false,
          code: 'RATE_LIMITED',
          error: '잠시 후 다시 등록해 주세요.',
          retryAfterSec: rate.retryAfterSec,
        });
      }
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const mode = typeof body.mode === 'string' ? body.mode.trim().toLowerCase() : '';
    if (!ALLOWED_MODES.has(mode)) {
      return res.status(400).json({ ok: false, error: '올바른 게임 모드가 아닙니다.' });
    }

    const playerName = sanitizeLeaderboardName(body.playerName);
    if (!playerName) {
      return res.status(400).json({ ok: false, error: '닉네임을 1~16자로 입력해 주세요.' });
    }

    const rawScore = Number(body.score);
    const score = Number.isFinite(rawScore) ? Math.floor(rawScore) : NaN;
    if (
      !Number.isInteger(score) ||
      score < MINIGAME_LEADERBOARD_MIN_SCORE ||
      score > MINIGAME_LEADERBOARD_MAX_SCORE
    ) {
      return res.status(400).json({
        ok: false,
        code: 'SCORE_BELOW_THRESHOLD',
        error: '100점 초과(101점 이상) 기록만 명예의 전당에 등록할 수 있습니다.',
      });
    }

    const rawMaxCombo = Number(body.maxCombo ?? 0);
    const maxCombo =
      Number.isFinite(rawMaxCombo) && rawMaxCombo >= 0
        ? Math.min(500, Math.floor(rawMaxCombo))
        : 0;
    const allClear = body.allClear === true ? 1 : 0;

    let clearTimeMs = null;
    if (body.clearTimeMs !== null && body.clearTimeMs !== undefined) {
      const parsedMs = Number(body.clearTimeMs);
      if (Number.isFinite(parsedMs) && parsedMs >= 0 && parsedMs <= 600000) {
        clearTimeMs = Math.floor(parsedMs);
      }
    }

    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();

    try {
      await db
        .prepare(
          `INSERT INTO minigame_leaderboard
            (id, mode, player_name, score, max_combo, all_clear, clear_time_ms, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(id, mode, playerName, score, maxCombo, allClear, clearTimeMs, createdAt);

      const [classic, fever] = await Promise.all([
        fetchTopEntriesByMode('classic'),
        fetchTopEntriesByMode('fever'),
      ]);
      const modeList = mode === 'fever' ? fever : classic;
      const rankIndex = modeList.findIndex((item) => item.id === id);

      return res.status(201).json({
        ok: true,
        entry: {
          id,
          mode,
          playerName,
          score,
          maxCombo,
          allClear: allClear === 1,
          clearTimeMs,
          createdAt,
          source: 'online',
        },
        rank: rankIndex >= 0 ? rankIndex + 1 : null,
        classic,
        fever,
      });
    } catch (err) {
      console.error('[minigameRoutes] POST /minigame/leaderboard failed:', err?.message || err);
      return res.status(500).json({ ok: false, error: '기록 등록에 실패했습니다.' });
    }
  });
}

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_FRUITBOX_PREFS,
  normalizeVisualStyle,
  sanitizePlayerName,
  sortAndTrimLeaderboard,
  submitLeaderboardScore,
  type LeaderboardEntry,
} from '../../src/minigame/fruitBoxStorage.ts';

describe('APPLE 10 minigame preferences & Hall of Fame storage', () => {
  it('keeps the current style identifiers as-is', () => {
    assert.equal(normalizeVisualStyle('neon3d'), 'neon3d');
    assert.equal(normalizeVisualStyle('paper2d'), 'paper2d');
  });

  it('migrates the legacy "original2d" preference to the new Paper 2D style', () => {
    assert.equal(normalizeVisualStyle('original2d'), 'paper2d');
  });

  it('falls back to the default style for unknown or malformed values', () => {
    for (const raw of [undefined, null, '', 'fruitbox', 42, {}, ['paper2d']]) {
      assert.equal(normalizeVisualStyle(raw), DEFAULT_FRUITBOX_PREFS.visualStyle);
    }
  });

  it('sanitizes player names and keeps top 5 entries > 100 sorted by score and crown', () => {
    assert.equal(sanitizePlayerName('  <Ace>  Player  '), 'Ace Player');
    const entries: LeaderboardEntry[] = [
      { id: 'low', mode: 'classic', playerName: 'Low', score: 100, maxCombo: 2, allClear: false, clearTimeMs: null, createdAt: '2026-01-01T00:00:00Z', source: 'local' },
      { id: '1', mode: 'classic', playerName: 'P1', score: 150, maxCombo: 4, allClear: false, clearTimeMs: null, createdAt: '2026-01-01T00:01:00Z', source: 'online' },
      { id: '2', mode: 'classic', playerName: 'P2', score: 220, maxCombo: 8, allClear: true, clearTimeMs: 80000, createdAt: '2026-01-01T00:02:00Z', source: 'online' },
      { id: '3', mode: 'classic', playerName: 'P3', score: 180, maxCombo: 5, allClear: false, clearTimeMs: null, createdAt: '2026-01-01T00:03:00Z', source: 'online' },
      { id: '4', mode: 'classic', playerName: 'P4', score: 130, maxCombo: 3, allClear: false, clearTimeMs: null, createdAt: '2026-01-01T00:04:00Z', source: 'online' },
      { id: '5', mode: 'classic', playerName: 'P5', score: 120, maxCombo: 3, allClear: false, clearTimeMs: null, createdAt: '2026-01-01T00:05:00Z', source: 'online' },
      { id: '6', mode: 'classic', playerName: 'P6', score: 110, maxCombo: 2, allClear: false, clearTimeMs: null, createdAt: '2026-01-01T00:06:00Z', source: 'online' },
    ];
    const top5 = sortAndTrimLeaderboard(entries);
    assert.equal(top5.length, 5);
    assert.deepEqual(
      top5.map((e) => e.id),
      ['2', '3', '1', '4', '5']
    );
    assert.equal(top5[0].allClear, true);
  });

  it('localizes leaderboard validation error messages for EN and KO', async () => {
    const emptyEn = await submitLeaderboardScore({
      mode: 'classic',
      playerName: '   ',
      score: 150,
      maxCombo: 2,
      allClear: false,
      clearTimeMs: null,
      lang: 'en',
    });
    assert.equal(emptyEn.ok, false);
    assert.equal(emptyEn.error, 'Please enter a nickname.');

    const lowEn = await submitLeaderboardScore({
      mode: 'classic',
      playerName: 'Alice',
      score: 80,
      maxCombo: 2,
      allClear: false,
      clearTimeMs: null,
      lang: 'en',
    });
    assert.equal(lowEn.ok, false);
    assert.equal(lowEn.error, 'Only scores of 101 or higher can be submitted.');

    const lowKo = await submitLeaderboardScore({
      mode: 'classic',
      playerName: 'Alice',
      score: 80,
      maxCombo: 2,
      allClear: false,
      clearTimeMs: null,
    });
    assert.equal(lowKo.ok, false);
    assert.equal(lowKo.error, '100점 초과(101점 이상)만 등록할 수 있습니다.');
  });
});

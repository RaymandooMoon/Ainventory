import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import express from 'express';
import { createApiRouter } from '../../server/api.js';
import db from '../../server/db.js';

function startTestServer() {
  const app = express();
  app.use('/api', createApiRouter());
  return new Promise<{ server: http.Server; baseUrl: string }>((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

test('APPLE 10 Hall of Fame API rejects <=100 scores and returns sorted Top 5 per mode with crown flag', async () => {
  const { server, baseUrl } = await startTestServer();
  try {
    const rejectRes = await fetch(`${baseUrl}/api/minigame/leaderboard`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'classic',
        playerName: 'Tester',
        score: 100,
        maxCombo: 2,
        allClear: false,
      }),
    });
    assert.equal(rejectRes.status, 400);

    const classicRes = await fetch(`${baseUrl}/api/minigame/leaderboard`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'classic',
        playerName: '  <b>CrownKing</b>  ',
        score: 245,
        maxCombo: 9,
        allClear: true,
        clearTimeMs: 91200,
      }),
    });
    assert.equal(classicRes.status, 201);
    const classicJson = (await classicRes.json()) as {
      ok: boolean;
      entry: { playerName: string; allClear: boolean; score: number };
      classic: Array<{ playerName: string; allClear: boolean; score: number }>;
    };
    assert.equal(classicJson.ok, true);
    assert.equal(classicJson.entry.playerName, 'bCrownKing/b');
    assert.equal(classicJson.entry.allClear, true);
    assert.ok(classicJson.classic.length >= 1 && classicJson.classic.length <= 5);

    const feverRes = await fetch(`${baseUrl}/api/minigame/leaderboard`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'fever',
        playerName: 'FeverAce',
        score: 412,
        maxCombo: 14,
        allClear: true,
        clearTimeMs: null,
      }),
    });
    assert.equal(feverRes.status, 201);

    const getRes = await fetch(`${baseUrl}/api/minigame/leaderboard`);
    assert.equal(getRes.status, 200);
    const listJson = (await getRes.json()) as {
      ok: boolean;
      classic: Array<{ score: number; allClear: boolean }>;
      fever: Array<{ score: number; allClear: boolean }>;
    };
    assert.equal(listJson.ok, true);
    assert.ok(listJson.classic.length <= 5);
    assert.ok(listJson.fever.length <= 5);
    assert.ok(listJson.classic.some((e) => e.score === 245 && e.allClear));
    assert.ok(listJson.fever.some((e) => e.score === 412 && e.allClear));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('APPLE 10 Hall of Fame API stores clearTimeMs only for non-negative finite numbers', async () => {
  const { server, baseUrl } = await startTestServer();
  const createdIds: string[] = [];
  const submit = async (playerName: string, clearTimeMs: unknown) => {
    const res = await fetch(`${baseUrl}/api/minigame/leaderboard`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'classic',
        playerName,
        score: 9991,
        maxCombo: 10,
        allClear: true,
        clearTimeMs,
      }),
    });
    assert.equal(res.status, 201, `playerName=${playerName}`);
    const json = (await res.json()) as {
      ok: boolean;
      entry: { id: string; clearTimeMs: number | null };
    };
    createdIds.push(json.entry.id);
    return json.entry;
  };

  try {
    const invalidInputs: Array<[string, unknown]> = [
      ['EmptyStr', ''],
      ['SpaceStr', '   '],
      ['BoolFalse', false],
      ['BoolTrue', true],
      ['NumStr', '1234'],
      ['EmptyArr', []],
      ['NegNum', -5],
    ];
    for (const [name, value] of invalidInputs) {
      const entry = await submit(name, value);
      assert.equal(entry.clearTimeMs, null, `expected null for ${name}`);
    }

    const realFast = await submit('RealFast', 50000);
    assert.equal(realFast.clearTimeMs, 50000);
    const realZero = await submit('RealZero', 0);
    assert.equal(realZero.clearTimeMs, 0);

    const getRes = await fetch(`${baseUrl}/api/minigame/leaderboard`);
    assert.equal(getRes.status, 200);
    const listJson = (await getRes.json()) as {
      ok: boolean;
      classic: Array<{ id: string; score: number; clearTimeMs: number | null }>;
    };
    const tied = listJson.classic.filter((e) => e.score === 9991);
    assert.equal(tied[0]?.id, realZero.id);
    assert.equal(tied[1]?.id, realFast.id);
    for (const entry of tied.slice(2)) {
      assert.equal(entry.clearTimeMs, null);
    }
  } finally {
    for (const id of createdIds) {
      await db.prepare('DELETE FROM minigame_leaderboard WHERE id = ?').run(id);
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

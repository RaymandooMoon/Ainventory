import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import express from 'express';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-cal-outfit-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'cal-outfit.db');

const dbMod = await import('../../server/db.js');
const { default: db, initDb, closeAndFlushDatabase } = dbMod;
const { registerCalendarRoutes } = await import('../../server/routes/calendarRoutes.js');

interface TestUser {
  id: number;
  username: string;
  defaultCloset: string;
}

const usersByToken = new Map<string, TestUser>();
let server: http.Server;
let baseUrl = '';

async function createUser(username: string): Promise<{ token: string; user: TestUser }> {
  const defaultCloset = `closet_${username}`;
  const nowIso = new Date().toISOString();
  const inserted = await db
    .prepare(
      `INSERT INTO users (
         username, email, password_hash, display_name, role, auth_provider,
         default_closet, closet_name, verified_at, verification_hash, created_at
       ) VALUES (?, ?, 'hash', ?, 'member', 'email', ?, ?, ?, 'vhash', ?)`
    )
    .run(username, `${username}@example.invalid`, username, defaultCloset, defaultCloset, nowIso, nowIso);
  const user: TestUser = { id: Number(inserted.lastInsertRowid), username, defaultCloset };
  const token = `tok_${username}`;
  usersByToken.set(token, user);
  return { token, user };
}

before(async () => {
  await initDb();
  const app = express();
  app.use(express.json());
  const router = express.Router();

  const requireStrictUserAuth: express.RequestHandler = (req, res, next) => {
    const auth = String(req.headers.authorization || '');
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    const u = usersByToken.get(token);
    if (!u) {
      res.status(401).json({ error: 'unauthorized' });
      return;
    }
    const r = req as express.Request & {
      user?: Record<string, unknown>;
      userClosetAuth?: Record<string, unknown>;
    };
    r.user = { id: u.id, username: u.username, role: 'member', defaultCloset: u.defaultCloset };
    r.userClosetAuth = { realClosets: [u.defaultCloset], wishlistCloset: null };
    next();
  };

  registerCalendarRoutes(router, {
    requireStrictUserAuth,
    requirePermission: () => (_req: express.Request, _res: express.Response, next: express.NextFunction) => next(),
    resolveAuthorizedClosets: (req: express.Request) => {
      const u = (req as express.Request & { user?: { defaultCloset?: string } }).user;
      const c = String(u?.defaultCloset || '');
      return { ok: true, primaryCloset: c, closets: [c] };
    },
    buildClosetInClause: (closets: string[], col: string) => ({
      clause: `${col} IN (${closets.map(() => '?').join(', ')})`,
      params: closets,
    }),
    parseGarmentRow: (row: unknown) => row,
    safeParseJsonArray: (raw: unknown, fallback: unknown[] = []) => {
      if (Array.isArray(raw)) return raw;
      if (typeof raw !== 'string') return fallback;
      try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : fallback;
      } catch {
        return fallback;
      }
    },
    escapeIcsText: (s: string) => s,
    canWriteClosetOwner: (req: express.Request, closetOwner: string) => {
      const u = (req as express.Request & { user?: { defaultCloset?: string } }).user;
      return String(u?.defaultCloset || '') === String(closetOwner || '');
    },
  });

  app.use('/api', router);
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        baseUrl = `http://127.0.0.1:${addr.port}`;
      }
      resolve();
    });
  });
});

after(async () => {
  await new Promise<void>((resolve) => {
    if (!server) {
      resolve();
      return;
    }
    server.close(() => resolve());
  });
  try {
    await closeAndFlushDatabase();
  } catch {
    // ignore teardown error
  }
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('calendar PATCH with stored unreadable outfit id', () => {
  it('accepts the unchanged stored outfit id while refusing a different unreadable outfit id', async () => {
    const memberA = await createUser('cal_member_a');
    const memberB = await createUser('cal_member_b');

    const storedOutfit = Number(
      (
        await db
          .prepare(
            "INSERT INTO outfits (closet_owner, title, occasion, season, item_ids, memo) VALUES (?, 'B Stored', 'daily', 'all', '[]', '')"
          )
          .run(memberB.user.defaultCloset)
      ).lastInsertRowid
    );
    const otherOutfit = Number(
      (
        await db
          .prepare(
            "INSERT INTO outfits (closet_owner, title, occasion, season, item_ids, memo) VALUES (?, 'B Other', 'daily', 'all', '[]', '')"
          )
          .run(memberB.user.defaultCloset)
      ).lastInsertRowid
    );
    const logId = Number(
      (
        await db
          .prepare(
            "INSERT INTO wear_logs (closet_owner, worn_date, outfit_id, item_ids, status, note) VALUES (?, '2026-12-20', ?, '[]', 'worn', 'old')"
          )
          .run(memberA.user.defaultCloset, storedOutfit)
      ).lastInsertRowid
    );

    const sameRes = await fetch(`${baseUrl}/api/calendar/${logId}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${memberA.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ outfit_id: storedOutfit, note: 'updated' }),
    });
    assert.equal(sameRes.status, 200);
    const updatedRow = await db
      .prepare('SELECT outfit_id, note FROM wear_logs WHERE id = ?')
      .get(logId);
    assert.equal(Number(updatedRow.outfit_id), storedOutfit);
    assert.equal(updatedRow.note, 'updated');

    const otherRes = await fetch(`${baseUrl}/api/calendar/${logId}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${memberA.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ outfit_id: otherOutfit }),
    });
    assert.equal(otherRes.status, 403);
  });
});

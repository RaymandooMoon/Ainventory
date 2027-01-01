// Returning members: two yes/no rows per member, totals only for the owner
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createDatabaseAdapter } from '../../server/dbAdapter.js';
import {
  countReturningMembers,
  createMemberReturnRecorder,
  ensureMemberReturnTable,
  getMemberReturnWeeks,
  koreanDayNumber,
  MEMBER_RETURN_RECORD_FROM,
  registerMemberReturnRoute,
  weeklyReturningMembers,
} from '../../server/memberReturnService.js';

const OWNER = 'owner@example.com';
const FROM = '2027-01-01';
/** Noon in Korea on the n-th day after 1 January 2027. */
const noon = (n: number) => Date.parse('2027-01-01T03:00:00Z') + n * 86_400_000;
const at = (n: number) => new Date(noon(n)).toISOString();

let dir = '';
let db: any;
let close: (() => void) | undefined;

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'member-returns-'));
  const made: any = await createDatabaseAdapter({ dbPath: path.join(dir, 'test.db') } as any);
  db = made.db ?? made;
  close = made.closeAndFlush;
  await db.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT, email TEXT, role TEXT, auth_provider TEXT, default_closet TEXT, created_at TEXT);
    CREATE TABLE garments (id INTEGER PRIMARY KEY AUTOINCREMENT, closet_owner TEXT, owner_user_id INTEGER, notes TEXT, created_at TEXT);
  `);
  await ensureMemberReturnTable(db);
});
after(() => {
  close?.();
  fs.rmSync(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  for (const table of ['member_return_report', 'member_return_weeks', 'garments', 'users']) await db.prepare(`DELETE FROM ${table}`).run();
});

async function member(id: number, signedUp: string, extra: Record<string, string> = {}) {
  const u = { username: `m${id}`, email: `m${id}@example.com`, role: 'member', auth_provider: 'email', ...extra };
  await db.prepare('INSERT INTO users (id, username, email, role, auth_provider, default_closet, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, u.username, u.email, u.role, u.auth_provider, `closet_${id}`, signedUp);
}
async function clothes(id: number, count: number, added: string, notes = '') {
  for (let i = 0; i < count; i += 1) {
    await db.prepare('INSERT INTO garments (closet_owner, owner_user_id, notes, created_at) VALUES (?, ?, ?, ?)').run(`closet_${id}`, id, notes, added);
  }
}
const visit = (id: number, day: number, recordFrom: string | null = FROM) =>
  createMemberReturnRecorder(db, { recordFrom, ownerEmail: OWNER, now: () => noon(day) })(id);

describe('recording a return', () => {
  it('is off until a start day is set', async () => {
    assert.equal(MEMBER_RETURN_RECORD_FROM, null);
    await member(1, at(0));
    assert.equal(await visit(1, 7, null), false);
    assert.deepEqual(await getMemberReturnWeeks(db, 1), []);
  });

  it('keeps a visit only on days 7 to 13 and 28 to 34, and nothing but the week', async () => {
    const expected: Record<number, number[]> = { 0: [], 6: [], 7: [1], 13: [1], 14: [], 27: [], 28: [4], 34: [4], 35: [] };
    for (const [day, weeks] of Object.entries(expected)) {
      await db.prepare('DELETE FROM member_return_weeks').run();
      await db.prepare('DELETE FROM users').run();
      await member(1, at(0));
      await visit(1, Number(day));
      assert.deepEqual(await getMemberReturnWeeks(db, 1), weeks, `day ${day}`);
    }
    await visit(1, 30);
    const row = await db.prepare('SELECT * FROM member_return_weeks').get();
    assert.deepEqual(Object.keys(row).sort(), ['user_id', 'week']);
  });

  it('goes by the Korean day at midnight and reads both stored time formats', async () => {
    assert.equal(koreanDayNumber('2027-01-01 14:59:59')! + 1, koreanDayNumber('2027-01-01 15:00:00'));
    assert.equal(koreanDayNumber('2027-01-01 15:00:00'), koreanDayNumber('2027-01-01T15:00:00.000Z'));
    assert.equal(koreanDayNumber('2027-01-01T15:00:00'), koreanDayNumber('2027-01-01T15:00:00Z'));
    assert.equal(koreanDayNumber(''), null);
    await member(1, '2027-01-01 14:59:59');
    const almost = createMemberReturnRecorder(db, { recordFrom: FROM, now: () => Date.parse('2027-01-07T14:59:59Z') });
    assert.equal(await almost(1), false);
    const then = createMemberReturnRecorder(db, { recordFrom: FROM, now: () => Date.parse('2027-01-07T15:00:00Z') });
    assert.equal(await then(1), true);
  });

  it('skips a window that began before recording did', async () => {
    await member(1, at(-10));
    assert.equal(await visit(1, 0), false);
    assert.equal(await visit(1, 18), true);
    assert.deepEqual(await getMemberReturnWeeks(db, 1), [4]);
  });

  it('leaves out demo, administrator and owner accounts, and unknown ids', async () => {
    await member(1, at(0), { role: 'admin' });
    await member(2, at(0), { auth_provider: 'onboarding_demo' });
    await member(3, at(0), { email: 'Owner@Example.com' });
    await member(4, at(0), { role: 'site_demo' });
    for (const id of [1, 2, 3, 4, 99, 0, NaN]) assert.equal(await visit(id, 8), false);
  });

  it('asks the database once a day per member and never throws', async () => {
    let asked = 0;
    const broken: any = { exec: async () => {}, prepare: () => { asked += 1; throw new Error('down'); } };
    let day = 8;
    const note = createMemberReturnRecorder(broken, { recordFrom: FROM, now: () => noon(day) });
    assert.equal(await note(1), false);
    assert.equal(await note(1), false);
    assert.equal(asked, 2, 'a failed try is repeated');

    await member(1, at(0));
    let reads = 0;
    const counting: any = { exec: (sql: string) => db.exec(sql), prepare: (sql: string) => { reads += 1; return db.prepare(sql); } };
    const quiet = createMemberReturnRecorder(counting, { recordFrom: FROM, now: () => noon(day) });
    await quiet(1);
    const first = reads;
    await quiet(1);
    assert.equal(reads, first);
    day = 9;
    await quiet(1);
    assert.ok(reads > first);
    assert.deepEqual(await getMemberReturnWeeks(db, 1), [1]);
  });

  it('goes away with the account', async () => {
    await member(1, at(0));
    await visit(1, 8);
    await db.prepare('DELETE FROM users WHERE id = 1').run();
    assert.deepEqual(await getMemberReturnWeeks(db, 1), []);
  });
});

describe('the totals', () => {
  const report = (day: number, recordFrom: string | null = FROM) =>
    countReturningMembers(db, { recordFrom, ownerEmail: OWNER, now: noon(day) });

  // Day 0 is Friday 1 January 2027, so Mondays are days 3, 10, 17, 24, 31, 38.
  it('holds both weeks when one member changes groups with unchanged totals', async () => {
    const weekly = (day: number) => weeklyReturningMembers(db, { recordFrom: FROM, now: noon(day) });
    for (let id = 1; id <= 12; id += 1) {
      await member(id, at(0));
      if (id <= 6) {
        await clothes(id, 1, at(1));
        await visit(id, 8);
      }
    }
    const first = await weekly(17);
    await db.prepare('DELETE FROM garments WHERE owner_user_id = 1').run();
    const next = await weekly(24);
    assert.deepEqual(next.weeks, first.weeks);
    assert.equal(next.weeksAsOf, first.asOf);
    await db.prepare('DELETE FROM garments').run();
    assert.equal((await weekly(31)).weeks[0].groups[0].members, 12);
  });

  it('counts a member only when the window is over, as of the last Monday', async () => {
    for (let id = 1; id <= 6; id += 1) await member(id, at(0));
    for (const id of [1, 2, 3]) await visit(id, 9);
    assert.deepEqual((await report(16)).weeks[0].total, { members: 0, returned: 0, percent: null });
    const week3 = await report(17);
    assert.equal(week3.asOf, '2027-01-18');
    assert.deepEqual(week3.weeks[0].total, { members: 6, returned: 3, percent: 50 });
    assert.deepEqual(week3.weeks[1].total, { members: 0, returned: 0, percent: null });
    assert.deepEqual(await report(23), week3, 'the same all week');
    assert.deepEqual((await report(38)).weeks[1].total, { members: 6, returned: 0, percent: 0 });
  });

  it('groups by the clothes added before the window, without starter clothes or the wish list', async () => {
    for (let id = 1; id <= 10; id += 1) await member(id, at(0));
    for (let id = 1; id <= 5; id += 1) {
      await clothes(id, 2, at(6));
      await clothes(id, 20, at(7));
      await visit(id, 7);
    }
    await clothes(6, 12, at(0), '[starter_capsule] basic');
    await db.prepare("INSERT INTO garments (closet_owner, owner_user_id, notes, created_at) VALUES ('wishlist_u6', 6, '', ?)").run(at(1));
    const [week1] = (await report(17)).weeks;
    assert.deepEqual(week1.groups, [
      { key: '0', members: 5, returned: 0, percent: 0 },
      { key: '1-9', members: 5, returned: 5, percent: 100 },
      { key: '10-39', members: 0, returned: 0, percent: null },
      { key: '40+', members: 0, returned: 0, percent: null },
    ]);
  });

  it('gives an old garment without an owner only to a closet with one member', async () => {
    for (let id = 1; id <= 10; id += 1) await member(id, at(0));
    await db.prepare("UPDATE users SET default_closet = 'ours' WHERE id IN (1, 2)").run();
    const old = (closet: string) => db.prepare("INSERT INTO garments (closet_owner, owner_user_id, notes, created_at) VALUES (?, NULL, '', ?)").run(closet, at(0));
    await old('ours');
    for (let id = 3; id <= 7; id += 1) await old(`closet_${id}`);
    assert.deepEqual((await report(17)).members.groups.map((g: any) => g.members), [5, 5, 0, 0]);
  });

  it('closes every split when one group anywhere is small', async () => {
    for (let id = 1; id <= 18; id += 1) await member(id, at(0));
    await clothes(1, 1, at(20));
    const { members, weeks } = await report(38);
    for (const table of [members, ...weeks]) assert.ok(table.groups.every((g: any) => g.hidden && Object.keys(g).length === 2));
    assert.deepEqual(members.total, { members: 18 });
    assert.deepEqual(weeks[0].total, { members: 18, returned: 0, percent: 0 });
  });

  it('closes a total that differs from the other week by a few members', async () => {
    for (let id = 1; id <= 5; id += 1) await member(id, at(0));
    await member(6, at(10));
    for (let id = 1; id <= 6; id += 1) await visit(id, id === 6 ? 18 : 8);
    const { weeks } = await report(38);
    assert.deepEqual(weeks[0].total, { members: 6, returned: 6, percent: 100 });
    assert.deepEqual(weeks[1].total, { hidden: true });
    assert.ok(weeks[1].groups.every((g: any) => g.hidden));
  });

  it('holds nothing about one member and says when recording is off', async () => {
    for (let id = 1; id <= 6; id += 1) await member(id, at(0));
    const off = await report(40, null);
    assert.equal(off.recordingFrom, null);
    assert.ok(off.weeks.every((w: any) => w.total.members === 0));
    assert.equal(/example\.com|closet_|"id"|m1/.test(JSON.stringify(await report(40))), false);
  });
});

describe('the owner route', () => {
  function route() {
    let handler: any;
    registerMemberReturnRoute({ get: (_path: string, fn: any) => { handler = fn; } } as any, {
      db, env: { CHAIRMAN_EMAIL: OWNER }, resolveOptionalSessionUser: async (req: any) => req.sessionUser, recordFrom: FROM, now: () => clock,
    } as any);
    return handler;
  }
  let clock = noon(17);
  async function call(sessionUser: any) {
    const handler = route();
    const res: any = { headers: {}, code: 200, setHeader(k: string, v: string) { this.headers[k] = v; }, status(c: number) { this.code = c; return this; }, json(b: any) { this.body = b; return this; } };
    await handler({ headers: {}, sessionUser }, res);
    return res;
  }

  it('answers the owner only and is never cached', async () => {
    for (const user of [null, { email: 'm1@example.com', role: 'member' }]) {
      const res = await call(user);
      assert.equal(res.code, 403);
      assert.deepEqual(res.body, { ok: false, error: 'DEV_HQ_CHAIRMAN_REQUIRED' });
    }
    const res = await call({ email: OWNER, role: 'member' });
    assert.equal(res.code, 200);
    assert.equal(res.headers['Cache-Control'], 'private, no-store');
    assert.equal(res.body.recordingFrom, FROM);
  });

  it('keeps the numbers until the next Monday, also when an account goes', async () => {
    const ask = async (day: number) => {
      clock = noon(day);
      return (await call({ email: OWNER, role: 'member' })).body;
    };
    for (let id = 1; id <= 10; id += 1) await member(id, at(0));
    for (let id = 1; id <= 6; id += 1) await visit(id, 8);
    const first = await ask(17);
    assert.deepEqual(first.weeks[0].total, { members: 10, returned: 6, percent: 60 });
    await db.prepare('DELETE FROM users WHERE id = 1').run();
    assert.deepEqual(await ask(23), first);

    const next = await ask(24);
    assert.deepEqual(next.members.total, { members: 9 });
    assert.deepEqual(next.weeks[0].total, first.weeks[0].total, 'one member less is not shown');
    assert.equal(next.weeksAsOf, first.asOf);

    for (let id = 11; id <= 16; id += 1) await member(id, at(1));
    const later = await ask(31);
    assert.deepEqual(later.weeks[0].total, { members: 15, returned: 5, percent: 33 });
    assert.equal(later.weeksAsOf, '2027-02-01');
  });
});

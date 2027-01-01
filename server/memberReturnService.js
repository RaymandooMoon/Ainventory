/**
 * How many members come back one week and four weeks after they signed up. Totals only.
 *
 * Kept per member: at most two rows, "was here in week 1" and "was here in week 4" after the
 * sign-up. No date, time, device, place or page is kept.
 */
import { STARTER_CAPSULE_NOTE_TAG } from '../src/shared/onboardingStarterCapsule.js';
import { resolveChairmanRecipient } from './devHqReportMailer.js';
import { resolveDevHqAccessTier } from './devHqRouter.js';

/**
 * First Korean day (YYYY-MM-DD) on which a return may be recorded. Null keeps recording off.
 * Set it only once the privacy policy names this record and its notice period is over.
 * @type {string | null}
 */
export const MEMBER_RETURN_RECORD_FROM = null;

/** Days after the sign-up day, both ends included. */
export const RETURN_WINDOWS = Object.freeze([
  Object.freeze({ week: 1, firstDay: 7, lastDay: 13 }),
  Object.freeze({ week: 4, firstDay: 28, lastDay: 34 }),
]);

/** A group with fewer members than this is never shown. */
export const MIN_GROUP_MEMBERS = 5;

const GARMENT_GROUPS = Object.freeze([
  Object.freeze({ key: '0', min: 0, max: 0 }),
  Object.freeze({ key: '1-9', min: 1, max: 9 }),
  Object.freeze({ key: '10-39', min: 10, max: 39 }),
  Object.freeze({ key: '40+', min: 40, max: Infinity }),
]);

const DAY_MS = 86_400_000;
const KST_OFFSET_MS = 9 * 3_600_000;

/** Number of the Korean day that holds this moment, or null. Stored times without a zone are UTC. */
export function koreanDayNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  let ms = value instanceof Date ? value.getTime() : typeof value === 'number' ? value : NaN;
  if (typeof value === 'string') {
    const raw = value.trim();
    ms = Date.parse(/^\d{4}-\d{2}-\d{2}[ T][\d:.]+$/.test(raw) ? `${raw.replace(' ', 'T')}Z` : raw);
  }
  return Number.isFinite(ms) ? Math.floor((ms + KST_OFFSET_MS) / DAY_MS) : null;
}

/** Day 0, 1 January 1970, was a Thursday. */
const lastMonday = (day) => day - ((day + 3) % 7);

/** Day number of a plain Korean date such as 2027-02-03, or null. */
function dayNumberOfDate(date) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) ? Date.parse(`${date}T00:00:00Z`) / DAY_MS : null;
}

const ready = new WeakMap();

export function ensureMemberReturnTable(db) {
  if (!ready.has(db)) {
    const made = Promise.resolve(db.exec(`
      CREATE TABLE IF NOT EXISTS member_return_weeks (
        user_id INTEGER NOT NULL,
        week INTEGER NOT NULL CHECK (week IN (1, 4)),
        PRIMARY KEY (user_id, week),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS member_return_report (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        made_for TEXT NOT NULL,
        report TEXT NOT NULL
      )
    `));
    made.catch(() => ready.delete(db));
    ready.set(db, made);
  }
  return ready.get(db);
}

// Real members only: no demo or sample account, no administrator, not the owner.
const MEMBER_SQL = `LOWER(COALESCE(u.role, 'member')) NOT IN ('admin', 'site_demo', 'sample_demo')
  AND COALESCE(u.auth_provider, '') NOT IN ('onboarding_demo', 'sample_demo')
  AND LOWER(COALESCE(u.username, '')) NOT IN ('sample', 'site_demo', 'demo', 'onboarding_demo')
  AND LOWER(COALESCE(u.email, '')) <> ?`;

/**
 * Notes that the signed-in member is here now, if today lies in one of the two windows.
 * Never throws and never delays the answer it is called from.
 *
 * @param {any} db
 * @param {{ recordFrom?: string | null; ownerEmail?: string; now?: () => number }} [options]
 */
export function createMemberReturnRecorder(db, {
  recordFrom = MEMBER_RETURN_RECORD_FROM, ownerEmail = '', now = Date.now,
} = {}) {
  const from = dayNumberOfDate(recordFrom);
  let seenDay = null;
  let seen = new Set();
  return async (userId) => {
    const today = koreanDayNumber(now());
    const id = Number(userId);
    if (from === null || today < from || !Number.isSafeInteger(id) || id <= 0) return false;
    if (seenDay !== today) { seenDay = today; seen = new Set(); }
    if (seen.has(id)) return false;
    seen.add(id);
    try {
      await ensureMemberReturnTable(db);
      const member = await db.prepare(`SELECT u.created_at FROM users u WHERE u.id = ? AND ${MEMBER_SQL}`)
        .get(id, ownerEmail.trim().toLowerCase());
      const signedUp = koreanDayNumber(member?.created_at);
      if (signedUp === null) return false;
      const window = RETURN_WINDOWS.find((w) => today >= signedUp + w.firstDay && today <= signedUp + w.lastDay);
      // A window that began before recording did would look like members staying away.
      if (!window || signedUp + window.firstDay < from) return false;
      await db.prepare('INSERT INTO member_return_weeks (user_id, week) VALUES (?, ?) ON CONFLICT (user_id, week) DO NOTHING')
        .run(id, window.week);
      return true;
    } catch (err) {
      seen.delete(id);
      console.warn('[memberReturn] not recorded:', String(err?.message || err).slice(0, 120));
      return false;
    }
  };
}

/** The weeks kept about one member, for their own data download. */
export async function getMemberReturnWeeks(db, userId) {
  await ensureMemberReturnTable(db);
  const rows = await db.prepare('SELECT week FROM member_return_weeks WHERE user_id = ? ORDER BY week').all(Number(userId));
  return rows.map((row) => Number(row.week));
}

const percent = (part, all) => (all > 0 ? Math.round((part / all) * 100) : null);

function groupMembers(rows) {
  const count = (list) => {
    const returned = list.filter((r) => r.returned).length;
    return { members: list.length, returned, percent: percent(returned, list.length) };
  };
  return {
    total: count(rows),
    groups: GARMENT_GROUPS.map(({ key, min, max }) => ({
      key, ...count(rows.filter((r) => r.garments >= min && r.garments <= max)),
    })),
  };
}

const isSmall = ({ members }) => members > 0 && members < MIN_GROUP_MEMBERS;

/**
 * Hides what could point at a few members. The tables cover the same people, so they are judged
 * together: one small group anywhere closes the split by clothes everywhere, and a week that
 * differs from the other week by a few members is closed too.
 */
function hideSmall(tables) {
  const showGroups = !tables.some(({ groups }) => groups.some(isSmall));
  const shown = [];
  return tables.map(({ week, total, groups }) => {
    const nearOther = week && shown.some((members) => isSmall({ members: Math.abs(members - total.members) }));
    const showTotal = !isSmall(total) && (total.members === 0 || !nearOther);
    if (showTotal && week) shown.push(total.members);
    return {
      total: showTotal ? total : { hidden: true },
      groups: showTotal && showGroups ? groups : groups.map(({ key }) => ({ key, hidden: true })),
    };
  });
}

const membersOnly = ({ returned: _returned, percent: _percent, ...rest }) => rest;

/**
 * Counts the totals for the owner's page. Holds no id, name, address or date of any member.
 * Accounts that were deleted are gone from both sides of the count, so the share reads high.
 * The numbers stand as of the last Monday in Korea: a page that moved every day would show one
 * member's return as the count goes up by one.
 * The split uses the clothes a member still has; deleting clothes can move someone to another group.
 *
 * @param {any} db
 * @param {{ recordFrom?: string | null; ownerEmail?: string; now?: number }} [options]
 */
export async function countReturningMembers(db, {
  recordFrom = MEMBER_RETURN_RECORD_FROM, ownerEmail = '', now = Date.now(),
} = {}) {
  await ensureMemberReturnTable(db);
  const today = koreanDayNumber(now);
  const asOf = lastMonday(today);
  const from = dayNumberOfDate(recordFrom);
  const members = (await db.prepare(`SELECT u.id, u.default_closet, u.created_at FROM users u WHERE ${MEMBER_SQL}`)
    .all(ownerEmail.trim().toLowerCase()))
    .map((u) => ({ id: Number(u.id), closet: String(u.default_closet || ''), signedUp: koreanDayNumber(u.created_at), days: [] }))
    .filter((u) => u.signedUp !== null && u.signedUp < asOf);

  const byId = new Map(members.map((m) => [m.id, m]));
  // An old garment without an owner counts only when its closet belongs to one member alone.
  const shared = new Set((await db.prepare('SELECT default_closet FROM users GROUP BY default_closet HAVING COUNT(*) > 1').all())
    .map((row) => String(row.default_closet || '')));
  const byCloset = new Map(members.filter((m) => m.closet && !shared.has(m.closet)).map((m) => [m.closet, m]));
  // The clothes a member added: no wish list and none of the starter clothes put there at sign-up.
  const garments = await db.prepare(`SELECT owner_user_id, closet_owner, created_at FROM garments
    WHERE closet_owner NOT LIKE 'wishlist%' AND COALESCE(notes, '') NOT LIKE ?`).all(`${STARTER_CAPSULE_NOTE_TAG}%`);
  for (const g of garments) {
    const member = g.owner_user_id ? byId.get(Number(g.owner_user_id)) : byCloset.get(String(g.closet_owner || ''));
    const day = koreanDayNumber(g.created_at);
    if (member && day !== null) member.days.push(day);
  }

  const back = new Set((await db.prepare('SELECT user_id, week FROM member_return_weeks').all())
    .map((row) => `${row.user_id}:${row.week}`));

  const [week1, week4, all] = hideSmall([
    ...RETURN_WINDOWS.map(({ week, firstDay, lastDay }) => ({ week, ...groupMembers(members
      // Counted once the window is over. Clothes added on the return don't decide the group.
      .filter((m) => from !== null && m.signedUp + firstDay >= from && m.signedUp + lastDay < asOf)
      .map((m) => ({
        garments: m.days.filter((day) => day < m.signedUp + firstDay).length,
        returned: back.has(`${m.id}:${week}`),
      }))) })),
    groupMembers(members.map((m) => ({ garments: m.days.length, returned: false }))),
  ]);
  return {
    minGroup: MIN_GROUP_MEMBERS,
    asOf: new Date(asOf * DAY_MS).toISOString().slice(0, 10),
    recordingFrom: from === null ? null : recordFrom,
    members: { total: membersOnly(all.total), groups: all.groups.map(membersOnly) },
    weeks: [week1, week4].map((table, i) => ({ ...RETURN_WINDOWS[i], ...table })),
  };
}

/** Numbers of the two weeks may replace the shown ones only when no change in them is small. */
function mayReplace(shown, fresh) {
  const safe = (before, after) => before.hidden || after.hidden ||
    (before.members === after.members && before.returned === after.returned) ||
    Math.abs(before.members - after.members) >= MIN_GROUP_MEMBERS;
  return !shown || fresh.every(({ total, groups }, i) =>
    safe(shown[i].total, total) && groups.every((group, j) => safe(shown[i].groups[j], group))
  );
}

/**
 * The report shown this week. It is worked out once, kept as totals, and not counted again
 * before the next Monday, so an account deleted in between doesn't show in the numbers. The two
 * weeks stay as they were until at least five members make the difference.
 *
 * @param {any} db
 * @param {{ recordFrom?: string | null; ownerEmail?: string; now?: number }} [options]
 */
export async function weeklyReturningMembers(db, options = {}) {
  await ensureMemberReturnTable(db);
  const read = async () => {
    const row = await db.prepare('SELECT made_for, report FROM member_return_report WHERE id = 1').get();
    return row ? { madeFor: String(row.made_for), report: JSON.parse(row.report) } : null;
  };
  const from = options.recordFrom === undefined ? MEMBER_RETURN_RECORD_FROM : options.recordFrom;
  const madeFor = `${lastMonday(koreanDayNumber(options.now ?? Date.now()))} ${from}`;
  const shown = await read();
  if (shown?.madeFor === madeFor) return shown.report;

  const fresh = await countReturningMembers(db, options);
  const sameStart = shown?.report.recordingFrom === fresh.recordingFrom;
  const keepWeeks = sameStart && !mayReplace(shown.report.weeks, fresh.weeks);
  const report = keepWeeks
    ? { ...fresh, weeks: shown.report.weeks, weeksAsOf: shown.report.weeksAsOf }
    : { ...fresh, weeksAsOf: fresh.asOf };
  // When two servers count at once, the first one stands.
  await db.prepare(`INSERT INTO member_return_report (id, made_for, report) VALUES (1, ?, ?)
    ON CONFLICT (id) DO UPDATE SET made_for = excluded.made_for, report = excluded.report
    WHERE member_return_report.made_for <> excluded.made_for`).run(madeFor, JSON.stringify(report));
  return (await read()).report;
}

/** Owner-only GET `/dev-hq/returning-members`: the totals above. */
export function registerMemberReturnRoute(router, {
  db, env = process.env, resolveOptionalSessionUser = null, recordFrom = MEMBER_RETURN_RECORD_FROM, now = Date.now,
}) {
  router.get('/dev-hq/returning-members', async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const access = await resolveDevHqAccessTier(req, { db, env, resolveOptionalSessionUser });
      if (!access.authenticated) return res.status(403).json({ ok: false, error: 'DEV_HQ_CHAIRMAN_REQUIRED' });
      const report = await weeklyReturningMembers(db, { recordFrom, ownerEmail: resolveChairmanRecipient(env), now: now() });
      return res.json({ ok: true, ...report });
    } catch (err) {
      console.warn('[memberReturn] report failed:', String(err?.message || err).slice(0, 120));
      return res.status(500).json({ ok: false, error: 'RETURNING_MEMBERS_FAILED' });
    }
  });
}

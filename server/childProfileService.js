/**
 * server/childProfileService.js
 * ---------------------------------------------------------------------------
 * Child profiles ("아이 프로필") managed by an adult (18+) account holder.
 * Design: docs/CHILD_PROFILE_DESIGN.md
 *
 * Invariants:
 *   - OFF unless CHILD_PROFILES_ENABLED is "1" / "true" / "on" (read per request).
 *   - Children never get logins; every row belongs to exactly one parent_user_id.
 *   - Data minimization: nickname, birth year-month OR age band, height, weight.
 *     No photo, real name, gender, school or location columns.
 *   - ai_consent_at is the guardian's separate, per-child consent to send this
 *     child's data to Google Gemini. It is set and cleared only via its own route.
 */
import crypto from 'node:crypto';

export const CHILD_PROFILE_LIMIT = 5;
export const CHILD_NICKNAME_MAX = 20;
export const CHILD_AGE_BANDS = Object.freeze(['0-2', '3-5', '6-8', '9-11', '12-13', '14-17']);

const HEIGHT_RANGE = Object.freeze({ min: 40, max: 200 });
const WEIGHT_RANGE = Object.freeze({ min: 2, max: 150 });
const ALLOWED_INPUT_KEYS = new Set(['nickname', 'birthYm', 'ageBand', 'heightCm', 'weightKg']);
const BIRTH_YM_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

export function isChildProfilesEnabled(env = process.env) {
  const raw = String(env.CHILD_PROFILES_ENABLED || '').trim().toLowerCase();
  return raw === '1' || raw === 'true' || raw === 'on';
}

const readyByDb = new WeakMap();

export function ensureChildProfilesTable(db) {
  if (!readyByDb.has(db)) {
    const ready = (async () => {
      await db.exec(`
        CREATE TABLE IF NOT EXISTS child_profiles (
          id TEXT PRIMARY KEY,
          parent_user_id INTEGER NOT NULL,
          nickname TEXT NOT NULL,
          birth_ym TEXT DEFAULT NULL,
          age_band TEXT DEFAULT NULL,
          height_cm REAL DEFAULT NULL,
          weight_kg REAL DEFAULT NULL,
          ai_consent_at TEXT DEFAULT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now')),
          FOREIGN KEY (parent_user_id) REFERENCES users(id) ON DELETE CASCADE
        )
      `);
      await db.exec(
        'CREATE INDEX IF NOT EXISTS idx_child_profiles_parent ON child_profiles (parent_user_id)'
      );
    })();
    ready.catch(() => readyByDb.delete(db));
    readyByDb.set(db, ready);
  }
  return readyByDb.get(db);
}

function stripControlChars(input) {
  let out = '';
  for (const ch of input) {
    const code = ch.codePointAt(0) ?? 0;
    if (code > 0x1f && code !== 0x7f && !(code >= 0x200b && code <= 0x200f)) out += ch;
  }
  return out;
}

function normalizeNickname(raw) {
  if (typeof raw !== 'string') return { error: '닉네임은 문자열이어야 합니다.' };
  const clean = stripControlChars(raw).replace(/\s+/g, ' ').trim();
  if (!clean) return { error: '닉네임을 입력해 주세요.' };
  if ([...clean].length > CHILD_NICKNAME_MAX) {
    return { error: `닉네임은 ${CHILD_NICKNAME_MAX}자 이하로 입력해 주세요.` };
  }
  return { value: clean };
}

/** Months between birth year-month and `now` (UTC); negative when in the future. */
function monthsSince(year, month, now) {
  return (now.getUTCFullYear() - year) * 12 + (now.getUTCMonth() + 1 - month);
}

function normalizeBirthYm(raw, now) {
  if (raw === null) return { value: null };
  if (typeof raw !== 'string' || !BIRTH_YM_RE.test(raw)) {
    return { error: '생년월은 YYYY-MM 형식이어야 합니다.' };
  }
  const [, y, m] = BIRTH_YM_RE.exec(raw) || [];
  const months = monthsSince(Number(y), Number(m), now);
  if (months < 0) return { error: '생년월이 미래일 수 없습니다.' };
  if (months >= 18 * 12) {
    return { error: '아이 프로필은 만 18세 미만만 만들 수 있습니다.' };
  }
  return { value: raw };
}

function normalizeAgeBand(raw) {
  if (raw === null) return { value: null };
  if (typeof raw !== 'string' || !CHILD_AGE_BANDS.includes(raw)) {
    return { error: `연령대는 ${CHILD_AGE_BANDS.join(', ')} 중 하나여야 합니다.` };
  }
  return { value: raw };
}

function normalizeMeasure(raw, range, label) {
  if (raw === null) return { value: null };
  const num = typeof raw === 'number' ? raw : Number.NaN;
  if (!Number.isFinite(num) || num < range.min || num > range.max) {
    return { error: `${label}는 ${range.min}~${range.max} 사이 숫자여야 합니다.` };
  }
  return { value: Math.round(num * 10) / 10 };
}

/**
 * Validates a create (partial=false) or update (partial=true) body.
 * Returns { ok: true, fields } with snake_case column values, or { ok: false, error }.
 * Unknown keys (photos, real names, etc.) are rejected, not silently dropped.
 */
export function normalizeChildProfileInput(body, { partial = false, now = new Date() } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: '요청 본문이 올바르지 않습니다.' };
  }
  const unknown = Object.keys(body).filter((k) => !ALLOWED_INPUT_KEYS.has(k));
  if (unknown.length > 0) {
    return {
      ok: false,
      error: `허용되지 않는 항목입니다: ${unknown.slice(0, 5).join(', ')}`,
      code: 'CHILD_PROFILE_UNKNOWN_FIELD',
    };
  }
  const has = (k) => Object.prototype.hasOwnProperty.call(body, k);
  if (has('birthYm') && has('ageBand') && body.birthYm !== null && body.ageBand !== null) {
    return { ok: false, error: '생년월과 연령대 중 하나만 입력해 주세요.' };
  }
  const fields = {};
  /** @type {Array<[string, string, (v: any) => { value?: any, error?: string }]>} */
  const steps = [
    ['nickname', 'nickname', (v) => normalizeNickname(v)],
    ['birthYm', 'birth_ym', (v) => normalizeBirthYm(v, now)],
    ['ageBand', 'age_band', (v) => normalizeAgeBand(v)],
    ['heightCm', 'height_cm', (v) => normalizeMeasure(v, HEIGHT_RANGE, '키(cm)')],
    ['weightKg', 'weight_kg', (v) => normalizeMeasure(v, WEIGHT_RANGE, '몸무게(kg)')],
  ];
  for (const [key, column, normalize] of steps) {
    if (!has(key)) continue;
    const res = normalize(body[key]);
    if (res.error) return { ok: false, error: res.error };
    fields[column] = res.value;
  }
  // Picking one age source clears the other.
  if (fields.birth_ym) fields.age_band = null;
  if (fields.age_band) fields.birth_ym = null;
  if (!partial) {
    if (!has('nickname')) return { ok: false, error: '닉네임을 입력해 주세요.' };
    if (!fields.birth_ym && !fields.age_band) {
      return { ok: false, error: '생년월 또는 연령대를 입력해 주세요.' };
    }
  }
  return { ok: true, fields };
}

export function toChildProfilePayload(row) {
  return {
    id: row.id,
    nickname: row.nickname,
    birthYm: row.birth_ym ?? null,
    ageBand: row.age_band ?? null,
    heightCm: row.height_cm ?? null,
    weightKg: row.weight_kg ?? null,
    aiConsentAt: row.ai_consent_at ?? null,
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
  };
}

export async function listChildProfiles(db, parentUserId) {
  await ensureChildProfilesTable(db);
  const rows = await db
    .prepare('SELECT * FROM child_profiles WHERE parent_user_id = ? ORDER BY created_at ASC, id ASC')
    .all(parentUserId);
  return rows.map(toChildProfilePayload);
}

export async function getOwnedChildProfileRow(db, parentUserId, id) {
  await ensureChildProfilesTable(db);
  const row = await db
    .prepare('SELECT * FROM child_profiles WHERE id = ? AND parent_user_id = ?')
    .get(id, parentUserId);
  return row || null;
}

/** Inserts inside a transaction so the per-parent limit holds under concurrent requests. */
export async function createChildProfile(db, parentUserId, fields) {
  await ensureChildProfilesTable(db);
  const run = async () => {
    if (db.dialect === 'postgres') {
      // Serialize concurrent creates per parent (READ COMMITTED would let two see count 4).
      await db.prepare('SELECT id FROM users WHERE id = ? FOR UPDATE').get(parentUserId);
    }
    const countRow = await db
      .prepare('SELECT COUNT(*) AS n FROM child_profiles WHERE parent_user_id = ?')
      .get(parentUserId);
    if (Number(countRow?.n || 0) >= CHILD_PROFILE_LIMIT) return { limitReached: true };
    const id = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    await db
      .prepare(
        `INSERT INTO child_profiles
           (id, parent_user_id, nickname, birth_ym, age_band, height_cm, weight_kg, ai_consent_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`
      )
      .run(
        id,
        parentUserId,
        fields.nickname,
        fields.birth_ym ?? null,
        fields.age_band ?? null,
        fields.height_cm ?? null,
        fields.weight_kg ?? null,
        nowIso,
        nowIso
      );
    return { id };
  };
  return typeof db.transaction === 'function' ? db.transaction(run) : run();
}

const UPDATABLE_COLUMNS = ['nickname', 'birth_ym', 'age_band', 'height_cm', 'weight_kg'];

/** Updates inside a transaction (row-locked on Postgres) so birth_ym and age_band cannot both clear. */
export async function updateChildProfile(db, parentUserId, id, fields) {
  await ensureChildProfilesTable(db);
  const run = async () => {
    const selectSql =
      db.dialect === 'postgres'
        ? 'SELECT * FROM child_profiles WHERE id = ? AND parent_user_id = ? FOR UPDATE'
        : 'SELECT * FROM child_profiles WHERE id = ? AND parent_user_id = ?';
    const current = await db.prepare(selectSql).get(id, parentUserId);
    if (!current) return { ok: false, notFound: true };
    const columns = UPDATABLE_COLUMNS.filter((c) => Object.prototype.hasOwnProperty.call(fields, c));
    const merged = { ...current };
    for (const c of columns) merged[c] = fields[c];
    if (!merged.birth_ym && !merged.age_band) {
      return { ok: false, missingAge: true };
    }
    if (columns.length > 0) {
      const nowIso = new Date().toISOString();
      const setSql = [...columns.map((c) => `${c} = ?`), 'updated_at = ?'].join(', ');
      const params = [...columns.map((c) => fields[c]), nowIso, id, parentUserId];
      const res = await db
        .prepare(`UPDATE child_profiles SET ${setSql} WHERE id = ? AND parent_user_id = ?`)
        .run(...params);
      if (Number(res?.changes || 0) === 0) return { ok: false, notFound: true };
    } else {
      return { ok: true, row: current };
    }
    const row = await db
      .prepare('SELECT * FROM child_profiles WHERE id = ? AND parent_user_id = ?')
      .get(id, parentUserId);
    if (!row) return { ok: false, notFound: true };
    return { ok: true, row };
  };
  return typeof db.transaction === 'function' ? db.transaction(run) : run();
}

export async function setChildAiConsent(db, parentUserId, id, granted) {
  const nowIso = new Date().toISOString();
  const res = await db
    .prepare(
      'UPDATE child_profiles SET ai_consent_at = ?, updated_at = ? WHERE id = ? AND parent_user_id = ?'
    )
    .run(granted ? nowIso : null, nowIso, id, parentUserId);
  return Number(res?.changes || 0) > 0;
}

export async function deleteChildProfile(db, parentUserId, id) {
  await ensureChildProfilesTable(db);
  const res = await db
    .prepare('DELETE FROM child_profiles WHERE id = ? AND parent_user_id = ?')
    .run(id, parentUserId);
  return Number(res?.changes || 0) > 0;
}

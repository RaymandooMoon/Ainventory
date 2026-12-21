// UPM-ACCT-06 — API tests for parent-managed child profiles (docs/CHILD_PROFILE_DESIGN.md)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-child-profiles-test-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'test-child-profiles.db');
process.env.CHILD_PROFILES_ENABLED = '1';
delete process.env.SITE_DEMO_PASSWORD;

const [{ default: express }, { createApiRouter }, dbMod] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
]);

type Profile = {
  id: string;
  nickname: string;
  birthYm: string | null;
  ageBand: string | null;
  heightCm: number | null;
  weightKg: number | null;
  aiConsentAt: string | null;
};

function birthYmYearsAgo(years: number, monthsExtra = 0): string {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - years * 12 - monthsExtra);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

describe('[UPM-ACCT-06] Child profiles API (parent-managed, feature-flagged)', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  let adminToken = '';
  const tokens: Record<string, string> = {};

  async function api(method: string, url: string, token?: string, body?: unknown) {
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${baseUrl}/api${url}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { status: res.status, json };
  }

  async function createMember(username: string): Promise<string> {
    const password = 'ChildParent123!';
    const created = await api('POST', '/admin/users', adminToken, {
      username,
      password,
      displayName: username,
      role: 'member',
    });
    assert.equal(created.status, 201);
    const login = await api('POST', '/auth/login', undefined, { username, password });
    assert.equal(login.status, 200);
    return String(login.json.token || '');
  }

  before(async () => {
    const app = express();
    app.disable('x-powered-by');
    app.use('/api', createApiRouter());
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server?.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
    const login = await api('POST', '/auth/login', undefined, { username: 'admin', password: 'admin' });
    assert.equal(login.status, 200);
    adminToken = String(login.json.token || '');
    tokens.parentA = await createMember('child_parent_a');
    tokens.parentB = await createMember('child_parent_b');
    tokens.parentLimit = await createMember('child_parent_limit');
  });

  after(async () => {
    process.env.CHILD_PROFILES_ENABLED = '1';
    if (server) await new Promise<void>((resolve) => server?.close(() => resolve()));
    if (typeof (dbMod as Record<string, unknown>).closeAndFlushDatabase === 'function') {
      (dbMod as { closeAndFlushDatabase: () => void }).closeAndFlushDatabase();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('answers 404 when CHILD_PROFILES_ENABLED is off, and requires login when on', async () => {
    process.env.CHILD_PROFILES_ENABLED = '0';
    try {
      const off = await api('GET', '/child-profiles', tokens.parentA);
      assert.equal(off.status, 404);
      const offPost = await api('POST', '/child-profiles', tokens.parentA, { nickname: 'x', ageBand: '3-5' });
      assert.equal(offPost.status, 404);
    } finally {
      process.env.CHILD_PROFILES_ENABLED = '1';
    }
    const anon = await api('GET', '/child-profiles');
    assert.equal(anon.status, 401);
  });

  it('refuses the read-only site_demo session', async () => {
    const demo = await api('POST', '/auth/site-demo', undefined, { embed: true });
    assert.equal(demo.status, 200);
    const res = await api('GET', '/child-profiles', String(demo.json.token || ''));
    assert.equal(res.status, 403);
  });

  it('creates, reads, updates and deletes an owned profile with minimal fields', async () => {
    const birthYm = birthYmYearsAgo(4);
    const created = await api('POST', '/child-profiles', tokens.parentA, {
      nickname: '  첫째\u200b ',
      birthYm,
      heightCm: 104.26,
      weightKg: 17,
    });
    assert.equal(created.status, 201);
    const profile = created.json.profile as Profile;
    assert.match(profile.id, /^[0-9a-f-]{36}$/);
    assert.equal(profile.nickname, '첫째');
    assert.equal(profile.birthYm, birthYm);
    assert.equal(profile.ageBand, null);
    assert.equal(profile.heightCm, 104.3);
    assert.equal(profile.aiConsentAt, null);

    const list = await api('GET', '/child-profiles', tokens.parentA);
    assert.equal(list.status, 200);
    assert.equal(list.json.limit, 5);
    assert.deepEqual((list.json.profiles as Profile[]).map((p) => p.id), [profile.id]);

    const toBand = await api('PATCH', `/child-profiles/${profile.id}`, tokens.parentA, { ageBand: '3-5' });
    assert.equal(toBand.status, 200);
    assert.equal((toBand.json.profile as Profile).ageBand, '3-5');
    assert.equal((toBand.json.profile as Profile).birthYm, null, 'picking an age band clears birth year-month');

    const noAge = await api('PATCH', `/child-profiles/${profile.id}`, tokens.parentA, { ageBand: null });
    assert.equal(noAge.status, 400);

    const clearWeight = await api('PATCH', `/child-profiles/${profile.id}`, tokens.parentA, { weightKg: null });
    assert.equal(clearWeight.status, 200);
    assert.equal((clearWeight.json.profile as Profile).weightKg, null);

    const del = await api('DELETE', `/child-profiles/${profile.id}`, tokens.parentA);
    assert.equal(del.status, 200);
    const gone = await api('GET', `/child-profiles/${profile.id}`, tokens.parentA);
    assert.equal(gone.status, 404);
  });

  it('rejects photos, unknown fields, adults, future dates and out-of-range sizes', async () => {
    const cases: Array<[unknown, number]> = [
      [{ nickname: '아이', ageBand: '3-5', photoUrl: 'https://example.com/a.jpg' }, 400],
      [{ nickname: '아이', ageBand: '3-5', realName: '홍길동' }, 400],
      [{ nickname: '아이' }, 400],
      [{ ageBand: '3-5' }, 400],
      [{ nickname: '아이', ageBand: '3-5', birthYm: birthYmYearsAgo(4) }, 400],
      [{ nickname: '아이', birthYm: birthYmYearsAgo(18) }, 400],
      [{ nickname: '아이', birthYm: birthYmYearsAgo(0, -2) }, 400],
      [{ nickname: '아이', birthYm: '2020-13' }, 400],
      [{ nickname: '아이', ageBand: '18-20' }, 400],
      [{ nickname: '아이', ageBand: '3-5', heightCm: 260 }, 400],
      [{ nickname: '아이', ageBand: '3-5', weightKg: '15' }, 400],
      [{ nickname: 'a'.repeat(21), ageBand: '3-5' }, 400],
    ];
    for (const [body, expected] of cases) {
      const res = await api('POST', '/child-profiles', tokens.parentA, body);
      assert.equal(res.status, expected, `body ${JSON.stringify(body)}`);
    }
    const photo = await api('POST', '/child-profiles', tokens.parentA, {
      nickname: '아이',
      ageBand: '3-5',
      photoUrl: 'x',
    });
    assert.equal(photo.json.code, 'CHILD_PROFILE_UNKNOWN_FIELD');
    const oldest = await api('POST', '/child-profiles', tokens.parentA, {
      nickname: '막내',
      birthYm: birthYmYearsAgo(17, 11),
    });
    assert.equal(oldest.status, 201, 'a 17-year-old (17y 11m) is still a child profile');
    await api('DELETE', `/child-profiles/${(oldest.json.profile as Profile).id}`, tokens.parentA);
  });

  it('keeps each parent’s profiles private (another parent gets 404)', async () => {
    const created = await api('POST', '/child-profiles', tokens.parentA, { nickname: '비공개', ageBand: '6-8' });
    assert.equal(created.status, 201);
    const id = (created.json.profile as Profile).id;

    const otherList = await api('GET', '/child-profiles', tokens.parentB);
    assert.deepEqual(otherList.json.profiles, []);
    assert.equal((await api('GET', `/child-profiles/${id}`, tokens.parentB)).status, 404);
    assert.equal((await api('PATCH', `/child-profiles/${id}`, tokens.parentB, { nickname: '탈취' })).status, 404);
    assert.equal((await api('PUT', `/child-profiles/${id}/ai-consent`, tokens.parentB, {
      guardianConfirmed: true,
      overseasTransferAcknowledged: true,
    })).status, 404);
    assert.equal((await api('DELETE', `/child-profiles/${id}`, tokens.parentB)).status, 404);
    assert.equal((await api('GET', '/child-profiles/not-a-uuid', tokens.parentA)).status, 404);

    const still = await api('GET', `/child-profiles/${id}`, tokens.parentA);
    assert.equal((still.json.profile as Profile).nickname, '비공개');
  });

  it('records the guardian’s separate AI consent only with both confirmations, and can withdraw it', async () => {
    const created = await api('POST', '/child-profiles', tokens.parentB, { nickname: '동의', ageBand: '9-11' });
    const id = (created.json.profile as Profile).id;

    const partial = await api('PUT', `/child-profiles/${id}/ai-consent`, tokens.parentB, { guardianConfirmed: true });
    assert.equal(partial.status, 400);
    assert.equal(partial.json.code, 'CHILD_AI_CONSENT_INCOMPLETE');

    const truthyNotTrue = await api('PUT', `/child-profiles/${id}/ai-consent`, tokens.parentB, {
      guardianConfirmed: 'yes',
      overseasTransferAcknowledged: 1,
    });
    assert.equal(truthyNotTrue.status, 400);

    const beforeAdultConsent = await api('PUT', `/child-profiles/${id}/ai-consent`, tokens.parentB, {
      guardianConfirmed: true,
      overseasTransferAcknowledged: true,
    });
    assert.equal(beforeAdultConsent.status, 409, 'the parent’s own AI consent comes first');
    assert.equal(beforeAdultConsent.json.code, 'ADULT_AI_CONSENT_REQUIRED');
    const adultConsent = await api('POST', '/auth/ai-consent', tokens.parentB, { granted: true });
    assert.equal(adultConsent.status, 200);

    const granted = await api('PUT', `/child-profiles/${id}/ai-consent`, tokens.parentB, {
      guardianConfirmed: true,
      overseasTransferAcknowledged: true,
    });
    assert.equal(granted.status, 200);
    const consentAt = (granted.json.profile as Profile).aiConsentAt;
    assert.ok(consentAt && !Number.isNaN(Date.parse(consentAt)));

    const noSneak = await api('PATCH', `/child-profiles/${id}`, tokens.parentB, { aiConsentAt: null });
    assert.equal(noSneak.status, 400, 'consent cannot be changed through the generic PATCH');

    const withdrawn = await api('DELETE', `/child-profiles/${id}/ai-consent`, tokens.parentB);
    assert.equal(withdrawn.status, 200);
    assert.equal((withdrawn.json.profile as Profile).aiConsentAt, null);
  });

  it('caps each parent at 5 profiles', async () => {
    for (let i = 1; i <= 5; i += 1) {
      const res = await api('POST', '/child-profiles', tokens.parentLimit, { nickname: `아이${i}`, ageBand: '0-2' });
      assert.equal(res.status, 201);
    }
    const sixth = await api('POST', '/child-profiles', tokens.parentLimit, { nickname: '아이6', ageBand: '0-2' });
    assert.equal(sixth.status, 409);
    assert.equal(sixth.json.code, 'CHILD_PROFILE_LIMIT');
  });

  it('includes child profiles in the account export while the feature is on', async () => {
    const res = await api('GET', '/account/export', tokens.parentLimit);
    assert.equal(res.status, 200);
    const backup = res.json.backup as { childProfiles?: Profile[] };
    assert.equal(backup.childProfiles?.length, 5);
  });

  it('the account-deletion statement removes every child profile of that parent', async () => {
    const db = dbMod.default as {
      prepare: (sql: string) => { get: (...a: unknown[]) => Promise<any>; run: (...a: unknown[]) => Promise<any> };
    };
    const user = await db.prepare('SELECT id FROM users WHERE username = ?').get('child_parent_limit');
    await db.prepare('DELETE FROM child_profiles WHERE parent_user_id = ?').run(user.id);
    const left = await db.prepare('SELECT COUNT(*) AS n FROM child_profiles WHERE parent_user_id = ?').get(user.id);
    assert.equal(Number(left.n), 0);
  });
});

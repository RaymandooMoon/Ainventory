// API tests verifying access checks at answer time for idempotency replays,
// calendar wear statistics, and newsletter unsubscribe requests.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-access-answer-test-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'test-access-answer.db');
process.env.NODE_ENV = 'test';
delete process.env.ADMIN_INITIAL_PASSWORD;
delete process.env.SITE_DEMO_PASSWORD;

const [
  { default: express },
  { createApiRouter },
  dbMod,
  idempotencyMod,
  newsletterRoutesMod,
  lifeServiceMod,
] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
  import('../../server/idempotencyStore.js'),
  import('../../server/routes/newsletterRoutes.js'),
  import('../../server/garmentLifeEventService.js'),
]);

interface DbLike {
  prepare: (sql: string) => {
    get: (...params: unknown[]) => Promise<Record<string, unknown> | undefined>;
    all: (...params: unknown[]) => Promise<Array<Record<string, unknown>>>;
    run: (...params: unknown[]) => Promise<{ changes: number; lastInsertRowid: number }>;
  };
}

interface MemberCtx {
  id: number;
  username: string;
  email: string;
  token: string;
  defaultCloset: string;
}

const db = dbMod.default as unknown as DbLike;

describe('Access checked when the answer is given', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  let adminToken = '';
  let owner!: MemberCtx;
  let member!: MemberCtx;
  let sharedClosetKey = '';
  let ownerSharedGarmentId = 0;
  let memberOwnGarmentId = 0;
  let siteDemoToken = '';

  async function api(
    method: string,
    url: string,
    token?: string,
    body?: unknown,
    extraHeaders?: Record<string, string>
  ) {
    const headers: Record<string, string> = { ...(extraHeaders || {}) };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${baseUrl}/api${url}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { status: res.status, headers: res.headers, json };
  }

  async function createMember(username: string, email: string): Promise<MemberCtx> {
    const password = 'AccessUser123!';
    const created = await api('POST', '/admin/users', adminToken, {
      username,
      email,
      password,
      displayName: username,
      role: 'member',
    });
    assert.equal(created.status, 201);
    const login = await api('POST', '/auth/login', undefined, { username, password });
    assert.equal(login.status, 200);
    const user = login.json.user as { id: number; defaultCloset: string };
    return {
      id: Number(user.id),
      username,
      email,
      token: String(login.json.token || ''),
      defaultCloset: user.defaultCloset,
    };
  }

  async function joinSharedCloset(inviter: MemberCtx, invitee: MemberCtx, closetKey: string) {
    const inv = await api('POST', '/closets/invitations', inviter.token, {
      closetKey,
      mode: 'invite',
      channel: 'link',
    });
    assert.equal(inv.status, 201);
    const invitePath = String(inv.json.invitePath || '');
    const rawToken = decodeURIComponent(invitePath.split('/').pop() || '');
    assert.ok(rawToken.length > 0);
    const accept = await api('POST', `/closets/invitations/${rawToken}/accept`, invitee.token, {});
    assert.equal(accept.status, 200);
  }

  async function setSharedRole(userId: number, closetKey: string, role: 'owner' | 'editor' | 'viewer') {
    const closetRow = (await db
      .prepare('SELECT id FROM closets WHERE closet_key = ?')
      .get(closetKey)) as { id: number } | undefined;
    assert.ok(closetRow);
    const upd = await db
      .prepare('UPDATE closet_members SET role = ? WHERE closet_id = ? AND user_id = ?')
      .run(role, closetRow.id, userId);
    assert.equal(upd.changes, 1);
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

    const adminLogin = await api('POST', '/auth/login', undefined, {
      username: 'admin',
      password: 'admin',
    });
    assert.equal(adminLogin.status, 200);
    adminToken = String(adminLogin.json.token || '');

    owner = await createMember('access_owner', 'owner@example.com');
    member = await createMember('access_member', 'member@example.com');

    const siteDemo = await api('POST', '/auth/site-demo', undefined, { embed: true });
    assert.equal(siteDemo.status, 200);
    siteDemoToken = String(siteDemo.json.token || '');

    const shared = await api('POST', '/closets', owner.token, { name: '테스트 공유 옷장' });
    assert.equal(shared.status, 201);
    sharedClosetKey = String((shared.json.closet as { closetKey: string }).closetKey);
    await joinSharedCloset(owner, member, sharedClosetKey);

    const gOwner = await api('POST', '/garments', owner.token, {
      closet_owner: sharedClosetKey,
      name: '공유 린넨 셔츠',
      category: 'top',
      subcategory: 'shirt',
      color_name: '화이트',
      color_hex: '#F2F1EC',
      wear_count: 1,
    });
    assert.equal(gOwner.status, 201);
    ownerSharedGarmentId = Number((gOwner.json.garment as { id: number }).id);
    await db
      .prepare('UPDATE garments SET last_worn_date = ? WHERE id = ?')
      .run('2026-12-01', ownerSharedGarmentId);

    const gMember = await api('POST', '/garments', member.token, {
      closet_owner: member.defaultCloset,
      name: '개인 코튼 니트',
      category: 'top',
      subcategory: 'knit',
      color_name: '네이비',
      color_hex: '#1C2538',
      wear_count: 0,
    });
    assert.equal(gMember.status, 201);
    memberOwnGarmentId = Number((gMember.json.garment as { id: number }).id);
  });

  after(async () => {
    if (server) await new Promise<void>((resolve) => server?.close(() => resolve()));
    if (typeof (dbMod as Record<string, unknown>).closeAndFlushDatabase === 'function') {
      (dbMod as { closeAndFlushDatabase: () => void }).closeAndFlushDatabase();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('checks closet and garment access before replaying stored idempotent responses', async () => {
    const today = lifeServiceMod.getSeoulTodayIso();

    const packingKey = 'idem-pack-access-0001';
    const garmentKey = 'idem-garm-access-0001';
    const wearKey = 'idem-wear-access-0001';
    const lifeKey = 'idem-life-access-0001';
    const outfitKey = 'idem-outf-access-0001';
    const calKey = 'idem-cal-access-0001';

    const packingBody = {
      closet_owner: sharedClosetKey,
      title: '비밀 출장 리스트',
      destination: '부산',
      items: [{ key: `g-${ownerSharedGarmentId}`, garment_id: ownerSharedGarmentId, name: '공유 린넨 셔츠' }],
    };
    const garmentBody = {
      closet_owner: sharedClosetKey,
      name: '공유 캐시미어 코트',
      category: 'outer',
      subcategory: 'coat',
      color_name: '카멜',
      color_hex: '#B58E63',
    };
    const lifeBody = {
      kind: 'wash',
      eventDate: today,
      method: 'dry_clean',
    };
    const outfitBody = {
      closet_owner: sharedClosetKey,
      title: '공유 데일리 코디',
      item_ids: [ownerSharedGarmentId],
    };
    const calBody = {
      closet_owner: sharedClosetKey,
      worn_date: '2026-12-05',
      status: 'worn',
      item_ids: [ownerSharedGarmentId],
      only_if_no_worn_log: true,
    };

    const p1 = await api('POST', '/packing-lists', member.token, packingBody, {
      'X-Idempotency-Key': packingKey,
    });
    assert.equal(p1.status, 201);

    const g1 = await api('POST', '/garments', member.token, garmentBody, {
      'X-Idempotency-Key': garmentKey,
    });
    assert.equal(g1.status, 201);
    const createdGarmentId = Number((g1.json.garment as { id: number }).id);

    const w1 = await api('POST', `/garments/${createdGarmentId}/wear`, member.token, {}, {
      'X-Idempotency-Key': wearKey,
    });
    assert.equal(w1.status, 200);

    const l1 = await api('POST', `/garments/${createdGarmentId}/life`, member.token, lifeBody, {
      'X-Idempotency-Key': lifeKey,
    });
    assert.equal(l1.status, 201);

    const o1 = await api('POST', '/outfits', member.token, outfitBody, {
      'X-Idempotency-Key': outfitKey,
    });
    assert.equal(o1.status, 201);

    const c1 = await api('POST', '/calendar', member.token, calBody, {
      'X-Idempotency-Key': calKey,
    });
    assert.equal(c1.status, 201);

    // While editor, replay succeeds
    const gReplayEditor = await api('POST', '/garments', member.token, garmentBody, {
      'X-Idempotency-Key': garmentKey,
    });
    assert.equal(gReplayEditor.status, 201);
    assert.equal(gReplayEditor.headers.get('x-idempotent-replay'), 'true');

    // Demoted to viewer: caller can still see the closet, so replay still works
    await setSharedRole(member.id, sharedClosetKey, 'viewer');
    const gReplayViewer = await api('POST', '/garments', member.token, garmentBody, {
      'X-Idempotency-Key': garmentKey,
    });
    assert.equal(gReplayViewer.status, 201);
    assert.equal(gReplayViewer.headers.get('x-idempotent-replay'), 'true');

    // After leaving shared closet: every replay is blocked without leaking stored body
    const leaveRes = await api('POST', `/closets/${sharedClosetKey}/leave`, member.token, {
      reclaimOwnedItems: false,
    });
    assert.equal(leaveRes.status, 200);

    const blockedChecks = [
      { res: await api('POST', '/packing-lists', member.token, packingBody, { 'X-Idempotency-Key': packingKey }), leak: '공유 린넨 셔츠' },
      { res: await api('POST', '/garments', member.token, garmentBody, { 'X-Idempotency-Key': garmentKey }), leak: '공유 캐시미어 코트' },
      { res: await api('POST', `/garments/${createdGarmentId}/wear`, member.token, {}, { 'X-Idempotency-Key': wearKey }), leak: '공유 캐시미어 코트' },
      { res: await api('POST', `/garments/${createdGarmentId}/life`, member.token, lifeBody, { 'X-Idempotency-Key': lifeKey }), leak: '개인 세탁 메모' },
      { res: await api('POST', '/outfits', member.token, outfitBody, { 'X-Idempotency-Key': outfitKey }), leak: sharedClosetKey },
      { res: await api('POST', '/calendar', member.token, calBody, { 'X-Idempotency-Key': calKey }), leak: '공유 린넨 셔츠' },
    ];
    for (const check of blockedChecks) {
      assert.equal(check.res.status, 403);
      assert.equal(check.res.headers.get('x-idempotent-replay'), null);
      assert.equal(JSON.stringify(check.res.json).includes(check.leak), false);
    }

    // Re-join as editor to test deleted resources (while caller remains in closet)
    await joinSharedCloset(owner, member, sharedClosetKey);

    const delGarment = await api('DELETE', `/garments/${createdGarmentId}`, owner.token);
    assert.equal(delGarment.status, 200);
    for (const res of [
      await api('POST', '/garments', member.token, garmentBody, { 'X-Idempotency-Key': garmentKey }),
      await api('POST', `/garments/${createdGarmentId}/wear`, member.token, {}, { 'X-Idempotency-Key': wearKey }),
      await api('POST', `/garments/${createdGarmentId}/life`, member.token, lifeBody, { 'X-Idempotency-Key': lifeKey }),
    ]) {
      assert.equal(res.status, 404);
      assert.equal(res.headers.get('x-idempotent-replay'), null);
      assert.equal(JSON.stringify(res.json).includes('공유 캐시미어 코트'), false);
    }

    // Deleting a garment referenced inside a stored packing list or calendar log blocks replay
    const delRefGarment = await api('POST', '/garments', owner.token, {
      closet_owner: sharedClosetKey,
      name: '삭제될 참조 셔츠',
      category: 'top',
      subcategory: 'shirt',
    });
    assert.equal(delRefGarment.status, 201);
    const refGid = Number((delRefGarment.json.garment as { id: number }).id);

    const refPackKey = 'idem-pack-delref-0001';
    const refPackBody = {
      closet_owner: sharedClosetKey,
      title: '삭제 참조 패킹',
      destination: '제주',
      items: [{ key: `g-${refGid}`, garment_id: refGid, name: '삭제될 참조 셔츠' }],
    };
    const refCalKey = 'idem-cal-delref-0001';
    const refCalBody = {
      closet_owner: sharedClosetKey,
      worn_date: '2026-12-06',
      status: 'worn',
      item_ids: [refGid],
      only_if_no_worn_log: true,
    };
    assert.equal((await api('POST', '/packing-lists', member.token, refPackBody, { 'X-Idempotency-Key': refPackKey })).status, 201);
    assert.equal((await api('POST', '/calendar', member.token, refCalBody, { 'X-Idempotency-Key': refCalKey })).status, 201);

    assert.equal((await api('DELETE', `/garments/${refGid}`, owner.token)).status, 200);
    const refPackReplay = await api('POST', '/packing-lists', member.token, refPackBody, { 'X-Idempotency-Key': refPackKey });
    assert.equal(refPackReplay.status, 404);
    assert.equal(JSON.stringify(refPackReplay.json).includes('삭제될 참조 셔츠'), false);
    const refCalReplay = await api('POST', '/calendar', member.token, refCalBody, { 'X-Idempotency-Key': refCalKey });
    assert.equal(refCalReplay.status, 404);
    assert.equal(JSON.stringify(refCalReplay.json).includes('삭제될 참조 셔츠'), false);
  });

  it('fails closed on idempotency replay when no access check or reason is provided', async (t) => {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      (req as unknown as { user: { id: number } }).user = { id: owner.id };
      next();
    });
    app.post(
      '/unchecked',
      idempotencyMod.createIdempotencyMiddleware(db, 'POST /unchecked'),
      (_req, res) => {
        res.status(201).json({ ok: true, secret: 'private-value' });
      }
    );
    app.post(
      '/declared-public',
      idempotencyMod.createIdempotencyMiddleware(db, 'POST /declared-public', {
        allowUncheckedReplayReason: 'Response contains only a boolean status and no personal data.',
      }),
      (_req, res) => {
        res.status(201).json({ ok: true });
      }
    );
    const srv = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    t.after(() => new Promise<void>((resolve) => srv.close(() => resolve())));
    const port = (srv.address() as AddressInfo).port;

    const u1 = await fetch(`http://127.0.0.1:${port}/unchecked`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Idempotency-Key': 'unchecked-key-0001' },
      body: JSON.stringify({ x: 1 }),
    });
    assert.equal(u1.status, 201);
    const u2 = await fetch(`http://127.0.0.1:${port}/unchecked`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Idempotency-Key': 'unchecked-key-0001' },
      body: JSON.stringify({ x: 1 }),
    });
    assert.equal(u2.status, 403);
    assert.equal(u2.headers.get('x-idempotent-replay'), null);
    const u2Body = (await u2.json()) as Record<string, unknown>;
    assert.equal(u2Body.code, 'IDEMPOTENCY_REPLAY_FORBIDDEN');
    assert.equal('secret' in u2Body, false);

    const d1 = await fetch(`http://127.0.0.1:${port}/declared-public`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Idempotency-Key': 'declared-key-0001' },
      body: JSON.stringify({ x: 1 }),
    });
    assert.equal(d1.status, 201);
    const d2 = await fetch(`http://127.0.0.1:${port}/declared-public`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Idempotency-Key': 'declared-key-0001' },
      body: JSON.stringify({ x: 1 }),
    });
    assert.equal(d2.status, 201);
    assert.equal(d2.headers.get('x-idempotent-replay'), 'true');
  });

  it('skips garment and outfit wear stats when caller lacks live write access in calendar routes', async () => {
    const gStats = await api('POST', '/garments', owner.token, {
      closet_owner: sharedClosetKey,
      name: '통계 검증 린넨 셔츠',
      category: 'top',
      subcategory: 'shirt',
      color_name: '화이트',
      color_hex: '#F2F1EC',
      wear_count: 1,
    });
    assert.equal(gStats.status, 201);
    const statsGarmentId = Number((gStats.json.garment as { id: number }).id);
    await db
      .prepare('UPDATE garments SET last_worn_date = ? WHERE id = ?')
      .run('2026-12-01', statsGarmentId);

    const readGarment = async (id: number) =>
      (await db.prepare('SELECT wear_count, last_worn_date FROM garments WHERE id = ?').get(id)) as {
        wear_count: number;
        last_worn_date: string | null;
      };

    const gBefore = await readGarment(statsGarmentId);
    assert.equal(Number(gBefore.wear_count), 1);
    assert.equal(gBefore.last_worn_date, '2026-12-01');

    // View-only member logs a shared garment in their own personal closet: entry saved, stats untouched
    await setSharedRole(member.id, sharedClosetKey, 'viewer');
    const viewerPost = await api('POST', '/calendar', member.token, {
      closet_owner: member.defaultCloset,
      worn_date: '2026-12-20',
      status: 'worn',
      item_ids: [statsGarmentId],
    });
    assert.equal(viewerPost.status, 201);
    assert.equal(viewerPost.json.wearCountSkipped, true);
    const viewerLogRow = (await db
      .prepare('SELECT counted_wears FROM wear_logs WHERE id = ?')
      .get(viewerPost.json.id)) as { counted_wears: string | null };
    assert.equal(viewerLogRow.counted_wears, '[]');
    const gAfterViewerPost = await readGarment(statsGarmentId);
    assert.equal(Number(gAfterViewerPost.wear_count), 1);
    assert.equal(gAfterViewerPost.last_worn_date, '2026-12-01');

    // Wear summary must exclude the view-only diary entry
    const lifeAfterViewerPost = await api('GET', `/garments/${statsGarmentId}/life`, owner.token);
    assert.equal(lifeAfterViewerPost.status, 200);
    assert.equal((lifeAfterViewerPost.json.wear as { days: number; logs: number }).days, 0);
    assert.equal((lifeAfterViewerPost.json.wear as { days: number; logs: number }).logs, 0);

    // Owner creates and deletes a real wear log: last_worn_date must not fall back to the uncounted 2026-12-20 diary entry
    const ownerRealLog = await api('POST', '/calendar', owner.token, {
      closet_owner: sharedClosetKey,
      worn_date: '2026-12-10',
      status: 'worn',
      item_ids: [statsGarmentId],
    });
    assert.equal(ownerRealLog.status, 201);
    assert.equal((await readGarment(statsGarmentId)).last_worn_date, '2026-12-10');
    const delOwnerReal = await api('DELETE', `/calendar/${ownerRealLog.json.id}`, owner.token);
    assert.equal(delOwnerReal.status, 200);
    assert.notEqual((await readGarment(statsGarmentId)).last_worn_date, '2026-12-20');

    // Legacy NULL row in member's closet counts only while member can write the target closet
    const legacyIns = await db
      .prepare(
        `INSERT INTO wear_logs (closet_owner, worn_date, outfit_id, item_ids, status, counted_wears)
         VALUES (?, ?, NULL, ?, 'worn', NULL)`
      )
      .run(member.defaultCloset, '2026-12-03', JSON.stringify([statsGarmentId]));
    const lifeLegacyAsViewer = await api('GET', `/garments/${statsGarmentId}/life`, owner.token);
    assert.equal((lifeLegacyAsViewer.json.wear as { days: number }).days, 0);
    await setSharedRole(member.id, sharedClosetKey, 'editor');
    const lifeLegacyAsEditor = await api('GET', `/garments/${statsGarmentId}/life`, owner.token);
    assert.equal((lifeLegacyAsEditor.json.wear as { days: number }).days, 1);
    await db.prepare('DELETE FROM wear_logs WHERE id = ?').run(legacyIns.lastInsertRowid);
    await setSharedRole(member.id, sharedClosetKey, 'viewer');

    // Forced order: promote viewer to editor and delete viewerPost -> no count is subtracted because it was never counted
    await setSharedRole(member.id, sharedClosetKey, 'editor');
    const delViewerPostAsEditor = await api('DELETE', `/calendar/${viewerPost.json.id}`, member.token);
    assert.equal(delViewerPostAsEditor.status, 200);
    assert.equal(Boolean(delViewerPostAsEditor.json.wearCountSkipped), false);
    assert.equal(Number((await readGarment(statsGarmentId)).wear_count), 1);
    await setSharedRole(member.id, sharedClosetKey, 'viewer');

    // Mixed entry: own garment increments and is recorded in counted_wears; read-only shared garment is excluded
    const mBefore = await readGarment(memberOwnGarmentId);
    const mixedPost = await api('POST', '/calendar', member.token, {
      closet_owner: member.defaultCloset,
      worn_date: '2026-12-19',
      status: 'worn',
      item_ids: [memberOwnGarmentId, statsGarmentId],
    });
    assert.equal(mixedPost.status, 201);
    assert.equal(mixedPost.json.wearCountSkipped, true);
    const mixedLogRow = (await db
      .prepare('SELECT counted_wears FROM wear_logs WHERE id = ?')
      .get(mixedPost.json.id)) as { counted_wears: string | null };
    assert.deepEqual(JSON.parse(String(mixedLogRow.counted_wears || '[]')), [
      { g: memberOwnGarmentId, d: '2026-12-19' },
    ]);
    assert.equal(Number((await readGarment(memberOwnGarmentId)).wear_count), Number(mBefore.wear_count) + 1);
    assert.equal(Number((await readGarment(statsGarmentId)).wear_count), 1);

    // Planned entry does not report wearCountSkipped
    const plannedPost = await api('POST', '/calendar', member.token, {
      closet_owner: member.defaultCloset,
      worn_date: '2026-12-21',
      status: 'planned',
      item_ids: [statsGarmentId],
    });
    assert.equal(plannedPost.status, 201);
    assert.equal(Boolean(plannedPost.json.wearCountSkipped), false);

    // Editor logs shared garment in personal closet -> stats DO update
    await setSharedRole(member.id, sharedClosetKey, 'editor');
    const editorPost1 = await api('POST', '/calendar', member.token, {
      closet_owner: member.defaultCloset,
      worn_date: '2026-12-18',
      status: 'worn',
      item_ids: [statsGarmentId],
    });
    assert.equal(editorPost1.status, 201);
    assert.equal(Boolean(editorPost1.json.wearCountSkipped), false);
    const editorPost2 = await api('POST', '/calendar', member.token, {
      closet_owner: member.defaultCloset,
      worn_date: '2026-12-17',
      status: 'worn',
      item_ids: [statsGarmentId],
    });
    assert.equal(editorPost2.status, 201);
    const gAfterEditor = await readGarment(statsGarmentId);
    assert.equal(Number(gAfterEditor.wear_count), 3);
    // Uncounted view-only diary entry (2026-12-20) must not affect last_worn_date
    assert.equal(gAfterEditor.last_worn_date, '2026-12-18');

    // Demote back to viewer: editing status, changing date, or deleting old entries must not change stats
    await setSharedRole(member.id, sharedClosetKey, 'viewer');

    const patchStatus = await api('PATCH', `/calendar/${editorPost1.json.id}`, member.token, {
      status: 'planned',
    });
    assert.equal(patchStatus.status, 200);
    assert.equal(patchStatus.json.wearCountSkipped, true);
    const editorPost1AfterViewerStatus = (await db
      .prepare('SELECT counted_wears FROM wear_logs WHERE id = ?')
      .get(editorPost1.json.id)) as { counted_wears: string | null };
    assert.deepEqual(
      JSON.parse(String(editorPost1AfterViewerStatus.counted_wears || '[]')),
      [{ g: statsGarmentId, d: '2026-12-18' }]
    );
    assert.equal(Number((await readGarment(statsGarmentId)).wear_count), 3);
    assert.equal((await readGarment(statsGarmentId)).last_worn_date, '2026-12-18');
    // Summary still reads frozen credit even though entry status was changed to planned
    const lifeAfterStatusChange = await api('GET', `/garments/${statsGarmentId}/life`, owner.token);
    assert.equal((lifeAfterStatusChange.json.wear as { days: number; logs: number; lastDate: string | null }).days, 2);
    assert.equal((lifeAfterStatusChange.json.wear as { days: number; logs: number; lastDate: string | null }).logs, 2);
    assert.equal((lifeAfterStatusChange.json.wear as { days: number; logs: number; lastDate: string | null }).lastDate, '2026-12-18');

    const patchDate = await api('PATCH', `/calendar/${editorPost2.json.id}`, member.token, {
      worn_date: '2026-12-10',
    });
    assert.equal(patchDate.status, 200);
    assert.equal(patchDate.json.wearCountSkipped, true);
    const editorPost2AfterViewerDate = (await db
      .prepare('SELECT counted_wears FROM wear_logs WHERE id = ?')
      .get(editorPost2.json.id)) as { counted_wears: string | null };
    assert.deepEqual(
      JSON.parse(String(editorPost2AfterViewerDate.counted_wears || '[]')),
      [{ g: statsGarmentId, d: '2026-12-17' }]
    );
    const lifeAfterDateChange = await api('GET', `/garments/${statsGarmentId}/life`, owner.token);
    assert.equal((lifeAfterDateChange.json.wear as { firstDate: string | null }).firstDate, '2026-12-17');
    assert.equal(Number((await readGarment(statsGarmentId)).wear_count), 3);
    assert.equal((await readGarment(statsGarmentId)).last_worn_date, '2026-12-18');

    const delAsViewer = await api('DELETE', `/calendar/${editorPost2.json.id}`, member.token);
    assert.equal(delAsViewer.status, 200);
    assert.equal(delAsViewer.json.wearCountSkipped, true);
    assert.equal(Number((await readGarment(statsGarmentId)).wear_count), 3);
    assert.equal(await db.prepare('SELECT id FROM wear_logs WHERE id = ?').get(editorPost2.json.id), undefined);
    const frozenAfterViewerDel = (await db
      .prepare(
        `SELECT * FROM wear_credits WHERE garment_id = ? AND worn_date = '2026-12-17'`
      )
      .all(statsGarmentId)) as Array<{
      garment_id: number | null;
      outfit_id: number | null;
      worn_date: string;
      credit_count: number;
    }>;
    assert.equal(frozenAfterViewerDel.length, 1);
    assert.equal(Number(frozenAfterViewerDel[0].garment_id), statsGarmentId);
    assert.equal(frozenAfterViewerDel[0].outfit_id, null);
    assert.equal(Number(frozenAfterViewerDel[0].credit_count), 1);
    assert.deepEqual(
      Object.keys(frozenAfterViewerDel[0]).sort(),
      ['created_at', 'credit_count', 'garment_id', 'id', 'outfit_id', 'worn_date']
    );
    const lifeAfterViewerDel = await api('GET', `/garments/${statsGarmentId}/life`, owner.token);
    assert.equal((lifeAfterViewerDel.json.wear as { days: number; logs: number; firstDate: string | null }).days, 2);
    assert.equal((lifeAfterViewerDel.json.wear as { days: number; logs: number; firstDate: string | null }).firstDate, '2026-12-17');

    // Forced order: once re-promoted to editor, deleting the entry switched to planned while viewer reconciles its kept count (-1)
    await setSharedRole(member.id, sharedClosetKey, 'editor');
    const delEditorPost1AsEditor = await api('DELETE', `/calendar/${editorPost1.json.id}`, member.token);
    assert.equal(delEditorPost1AsEditor.status, 200);
    assert.equal(Number((await readGarment(statsGarmentId)).wear_count), 2);
    // Remaining summary reflects only the preserved 2026-12-17 credit in wear_credits
    const lifeAfterDelEditorPost1 = await api('GET', `/garments/${statsGarmentId}/life`, owner.token);
    assert.equal((lifeAfterDelEditorPost1.json.wear as { days: number; logs: number; firstDate: string | null; lastDate: string | null }).days, 1);
    assert.equal((lifeAfterDelEditorPost1.json.wear as { days: number; logs: number; firstDate: string | null; lastDate: string | null }).logs, 1);
    assert.equal((lifeAfterDelEditorPost1.json.wear as { days: number; logs: number; firstDate: string | null; lastDate: string | null }).firstDate, '2026-12-17');
    assert.equal((lifeAfterDelEditorPost1.json.wear as { days: number; logs: number; firstDate: string | null; lastDate: string | null }).lastDate, '2026-12-17');
    const sharedOutfit = await api('POST', '/outfits', member.token, {
      closet_owner: sharedClosetKey,
      title: '통계 보호 코디',
      item_ids: [statsGarmentId],
    });
    assert.equal(sharedOutfit.status, 201);
    const sharedOutfitId = Number(sharedOutfit.json.id);

    const entryToDelete = await api('POST', '/calendar', member.token, {
      closet_owner: member.defaultCloset,
      worn_date: '2026-12-15',
      status: 'worn',
      outfit_id: sharedOutfitId,
      item_ids: [statsGarmentId],
    });
    assert.equal(entryToDelete.status, 201);
    const entryToSwap = await api('POST', '/calendar', member.token, {
      closet_owner: member.defaultCloset,
      worn_date: '2026-12-14',
      status: 'worn',
      item_ids: [statsGarmentId],
    });
    assert.equal(entryToSwap.status, 201);
    const entryOutfitOnly = await api('POST', '/calendar', member.token, {
      closet_owner: member.defaultCloset,
      worn_date: '2026-12-13',
      status: 'worn',
      outfit_id: sharedOutfitId,
      item_ids: [],
    });
    assert.equal(entryOutfitOnly.status, 201);
    assert.equal(Number((await readGarment(statsGarmentId)).wear_count), 5);
    const outfitBeforeLeave = (await db
      .prepare('SELECT wear_count FROM outfits WHERE id = ?')
      .get(sharedOutfitId)) as { wear_count: number };
    assert.equal(Number(outfitBeforeLeave.wear_count), 2);

    const leaveAfterStats = await api('POST', `/closets/${sharedClosetKey}/leave`, member.token, {
      reclaimOwnedItems: false,
    });
    assert.equal(leaveAfterStats.status, 200);

    // After leaving shared closet: editing note/weather/date/status WITHOUT item_ids succeeds and leaves stats alone
    const patchNoteAfterLeave = await api('PATCH', `/calendar/${entryToSwap.json.id}`, member.token, {
      note: '퇴장 후 메모 수정',
      weather_summary: '흐림',
      temp_c: 9,
    });
    assert.equal(patchNoteAfterLeave.status, 200);
    assert.equal((patchNoteAfterLeave.json.log as { note: string }).note, '퇴장 후 메모 수정');
    // The garment stays on the entry, but its id is no longer sent to a member who can't open it.
    assert.deepEqual((patchNoteAfterLeave.json.log as { item_ids: number[] }).item_ids, []);
    assert.equal((patchNoteAfterLeave.json.log as { hidden_item_count?: number }).hidden_item_count, 1);
    const readStoredItemIds = async () =>
      JSON.parse(
        ((await db
          .prepare('SELECT item_ids FROM wear_logs WHERE id = ?')
          .get(entryToSwap.json.id)) as { item_ids: string }).item_ids
      ) as number[];
    assert.deepEqual(await readStoredItemIds(), [statsGarmentId]);
    assert.equal(Number((await readGarment(statsGarmentId)).wear_count), 5);

    const patchDateAfterLeave = await api('PATCH', `/calendar/${entryToSwap.json.id}`, member.token, {
      worn_date: '2026-12-11',
    });
    assert.equal(patchDateAfterLeave.status, 200);
    assert.equal(patchDateAfterLeave.json.wearCountSkipped, true);
    const swapAfterDateRow = (await db
      .prepare('SELECT counted_wears FROM wear_logs WHERE id = ?')
      .get(entryToSwap.json.id)) as { counted_wears: string | null };
    assert.deepEqual(
      JSON.parse(String(swapAfterDateRow.counted_wears || '[]')),
      [{ g: statsGarmentId, d: '2026-12-14' }]
    );
    assert.equal(Number((await readGarment(statsGarmentId)).wear_count), 5);

    const patchStatusAfterLeave = await api('PATCH', `/calendar/${entryToSwap.json.id}`, member.token, {
      status: 'planned',
    });
    assert.equal(patchStatusAfterLeave.status, 200);
    assert.equal(patchStatusAfterLeave.json.wearCountSkipped, true);
    assert.equal(Number((await readGarment(statsGarmentId)).wear_count), 5);

    // Even if the now-out-of-reach garment becomes inactive, moving an old entry to today without item_ids still works
    await db.prepare('UPDATE garments SET status = ? WHERE id = ?').run('donated', statsGarmentId);
    const patchTodayInactiveAfterLeave = await api('PATCH', `/calendar/${entryToSwap.json.id}`, member.token, {
      worn_date: lifeServiceMod.getSeoulTodayIso(),
      status: 'worn',
    });
    assert.equal(patchTodayInactiveAfterLeave.status, 200);
    assert.equal(patchTodayInactiveAfterLeave.json.wearCountSkipped, true);
    await db.prepare('UPDATE garments SET status = ? WHERE id = ?').run('active', statsGarmentId);

    // Explicitly changing item_ids to an out-of-reach garment not in the row is dropped like a missing number
    const foreignWearBefore = Number((await readGarment(ownerSharedGarmentId)).wear_count);
    const setForeignItemAfterLeave = await api('PATCH', `/calendar/${entryToSwap.json.id}`, member.token, {
      item_ids: [ownerSharedGarmentId],
    });
    const setMissingItemAfterLeave = await api('PATCH', `/calendar/${entryToSwap.json.id}`, member.token, {
      item_ids: [99999999],
    });
    assert.equal(setForeignItemAfterLeave.status, 200);
    assert.equal(setMissingItemAfterLeave.status, 200);
    assert.deepEqual((setForeignItemAfterLeave.json.log as { item_ids: number[] }).item_ids, []);
    assert.deepEqual((setMissingItemAfterLeave.json.log as { item_ids: number[] }).item_ids, []);
    assert.deepEqual(await readStoredItemIds(), [statsGarmentId]);
    assert.equal(Number((await readGarment(ownerSharedGarmentId)).wear_count), foreignWearBefore);

    // A cached older client sending back an out-of-reach garment already in the row keeps it without error
    const resendStoredHiddenAfterLeave = await api('PATCH', `/calendar/${entryToSwap.json.id}`, member.token, {
      item_ids: [statsGarmentId],
    });
    assert.equal(resendStoredHiddenAfterLeave.status, 200);
    const resendStoredLog = resendStoredHiddenAfterLeave.json.log as {
      item_ids: number[];
      hidden_item_count?: number;
    };
    assert.deepEqual(resendStoredLog.item_ids, []);
    assert.equal(resendStoredLog.hidden_item_count, 1);
    assert.deepEqual(await readStoredItemIds(), [statsGarmentId]);
    assert.equal(Number((await readGarment(statsGarmentId)).wear_count), 5);

    // Changing accessible selection with keep_unreadable_items preserves the out-of-reach garment without touching its count
    const addOwnKeepUnreadable = await api('PATCH', `/calendar/${entryToSwap.json.id}`, member.token, {
      item_ids: [memberOwnGarmentId],
      keep_unreadable_items: true,
    });
    assert.equal(addOwnKeepUnreadable.status, 200);
    const keptLog = addOwnKeepUnreadable.json.log as { item_ids: number[]; hidden_item_count?: number };
    assert.deepEqual(keptLog.item_ids, [memberOwnGarmentId]);
    assert.equal(keptLog.hidden_item_count, 1);
    const storedKeptIds = await readStoredItemIds();
    assert.equal(storedKeptIds.includes(memberOwnGarmentId), true);
    assert.equal(storedKeptIds.includes(statsGarmentId), true);
    assert.equal(Number((await readGarment(statsGarmentId)).wear_count), 5);

    // Keeping unreadable items with empty accessible selection also succeeds
    const emptyKeepUnreadable = await api('PATCH', `/calendar/${entryToSwap.json.id}`, member.token, {
      item_ids: [],
      keep_unreadable_items: true,
    });
    assert.equal(emptyKeepUnreadable.status, 200);
    assert.deepEqual((emptyKeepUnreadable.json.log as { item_ids: number[] }).item_ids, []);
    assert.deepEqual(await readStoredItemIds(), [statsGarmentId]);
    assert.equal(Number((await readGarment(statsGarmentId)).wear_count), 5);

    // Outfit-only entry stays editable and deletable after leaving without touching outfit stats
    const patchOutfitOnlyAfterLeave = await api('PATCH', `/calendar/${entryOutfitOnly.json.id}`, member.token, {
      status: 'planned',
      note: '코디 메모 수정',
    });
    assert.equal(patchOutfitOnlyAfterLeave.status, 200);
    assert.equal(patchOutfitOnlyAfterLeave.json.wearCountSkipped, true);
    assert.equal(Number(((await db.prepare('SELECT wear_count FROM outfits WHERE id = ?').get(sharedOutfitId)) as { wear_count: number }).wear_count), 2);

    const delOutfitOnlyAfterLeave = await api('DELETE', `/calendar/${entryOutfitOnly.json.id}`, member.token);
    assert.equal(delOutfitOnlyAfterLeave.status, 200);
    // Decrement was skipped when switched to planned after leaving, so frozen outfit credit moves to wear_credits
    assert.equal(delOutfitOnlyAfterLeave.json.wearCountSkipped, true);
    const frozenOutfitCredit = (await db
      .prepare(
        `SELECT outfit_id, garment_id, credit_count FROM wear_credits WHERE outfit_id = ? AND worn_date = '2026-12-13'`
      )
      .get(sharedOutfitId)) as { outfit_id: number; garment_id: number | null; credit_count: number } | undefined;
    assert.ok(frozenOutfitCredit);
    assert.equal(Number(frozenOutfitCredit.outfit_id), sharedOutfitId);
    assert.equal(frozenOutfitCredit.garment_id, null);
    assert.equal(Number(frozenOutfitCredit.credit_count), 1);
    assert.equal(Number(((await db.prepare('SELECT wear_count FROM outfits WHERE id = ?').get(sharedOutfitId)) as { wear_count: number }).wear_count), 2);

    const delAfterLeave = await api('DELETE', `/calendar/${entryToDelete.json.id}`, member.token);
    assert.equal(delAfterLeave.status, 200);
    assert.equal(delAfterLeave.json.wearCountSkipped, true);
    assert.equal(Number((await readGarment(statsGarmentId)).wear_count), 5);
    const outfitAfterLeave = (await db
      .prepare('SELECT wear_count FROM outfits WHERE id = ?')
      .get(sharedOutfitId)) as { wear_count: number };
    assert.equal(Number(outfitAfterLeave.wear_count), 2);

    const swapAfterLeave = await api('PATCH', `/calendar/${entryToSwap.json.id}`, member.token, {
      item_ids: [memberOwnGarmentId],
    });
    assert.equal(swapAfterLeave.status, 200);
    assert.equal(swapAfterLeave.json.wearCountSkipped, true);
    assert.equal(Number((await readGarment(statsGarmentId)).wear_count), 5);
  });

  it('keeps frozen and writable outfit credits apart without double counting and handles account deletion and normal flow', async () => {
    const readGarment = async (id: number) =>
      (await db.prepare('SELECT wear_count, last_worn_date FROM garments WHERE id = ?').get(id)) as {
        wear_count: number;
        last_worn_date: string | null;
      };
    const readOutfit = async (id: number) =>
      (await db.prepare('SELECT wear_count, last_worn_date FROM outfits WHERE id = ?').get(id)) as {
        wear_count: number;
        last_worn_date: string | null;
      };
    const readCounted = async (id: unknown) => {
      const row = (await db
        .prepare('SELECT counted_wears FROM wear_logs WHERE id = ?')
        .get(id)) as { counted_wears: string | null };
      return JSON.parse(String(row.counted_wears || '[]')) as Array<{
        g?: number;
        o?: number;
        d: string;
      }>;
    };

    // 1. Outfit A (out of reach) -> B (writable) -> A (re-joined as editor): no double counting
    const gACreated = await api('POST', '/garments', owner.token, {
      closet_owner: sharedClosetKey,
      name: 'AC5 공유 자켓',
      category: 'outer',
      subcategory: 'jacket',
      color_name: '차콜',
      color_hex: '#3A3A3C',
    });
    assert.equal(gACreated.status, 201);
    const gAId = Number((gACreated.json.garment as { id: number }).id);
    const oACreated = await api('POST', '/outfits', owner.token, {
      closet_owner: sharedClosetKey,
      title: 'AC5 코디 A',
      item_ids: [gAId],
    });
    assert.equal(oACreated.status, 201);
    const outfitAId = Number(oACreated.json.id);

    const tempMember = await createMember('ac5_member', 'ac5_member@example.com');
    await joinSharedCloset(owner, tempMember, sharedClosetKey);
    await setSharedRole(tempMember.id, sharedClosetKey, 'editor');

    const gBCreated = await api('POST', '/garments', tempMember.token, {
      closet_owner: tempMember.defaultCloset,
      name: 'AC5 개인 셔츠',
      category: 'top',
      subcategory: 'shirt',
      color_name: '화이트',
      color_hex: '#F2F1EC',
    });
    assert.equal(gBCreated.status, 201);
    const gBId = Number((gBCreated.json.garment as { id: number }).id);
    const oBCreated = await api('POST', '/outfits', tempMember.token, {
      closet_owner: tempMember.defaultCloset,
      title: 'AC5 코디 B',
      item_ids: [gBId],
    });
    assert.equal(oBCreated.status, 201);
    const outfitBId = Number(oBCreated.json.id);

    const swapEntry = await api('POST', '/calendar', tempMember.token, {
      closet_owner: tempMember.defaultCloset,
      worn_date: '2026-12-14',
      status: 'worn',
      outfit_id: outfitAId,
      item_ids: [],
    });
    assert.equal(swapEntry.status, 201);
    assert.equal(Number((await readGarment(gAId)).wear_count), 1);
    assert.equal(Number((await readOutfit(outfitAId)).wear_count), 1);
    assert.deepEqual(await readCounted(swapEntry.json.id), [
      { g: gAId, d: '2026-12-14' },
      { o: outfitAId, d: '2026-12-14' },
    ]);

    const leaveRes = await api('POST', `/closets/${sharedClosetKey}/leave`, tempMember.token, {
      reclaimOwnedItems: false,
    });
    assert.equal(leaveRes.status, 200);

    // Switch A (out of reach) -> B (writable) with a new date: keeps frozen A (2026-12-14) and adds B (2026-12-16)
    const switchToB = await api('PATCH', `/calendar/${swapEntry.json.id}`, tempMember.token, {
      outfit_id: outfitBId,
      item_ids: [gBId],
      worn_date: '2026-12-16',
    });
    assert.equal(switchToB.status, 200);
    assert.equal(switchToB.json.wearCountSkipped, true);
    assert.equal(Number((await readGarment(gAId)).wear_count), 1);
    assert.equal(Number((await readOutfit(outfitAId)).wear_count), 1);
    assert.equal(Number((await readGarment(gBId)).wear_count), 1);
    assert.equal(Number((await readOutfit(outfitBId)).wear_count), 1);
    assert.deepEqual(await readCounted(swapEntry.json.id), [
      { g: gAId, d: '2026-12-14' },
      { g: gBId, d: '2026-12-16' },
      { o: outfitAId, d: '2026-12-14' },
      { o: outfitBId, d: '2026-12-16' },
    ]);

    // Re-join as editor and switch back to A: A must not be counted again, B returns to 0
    await joinSharedCloset(owner, tempMember, sharedClosetKey);
    await setSharedRole(tempMember.id, sharedClosetKey, 'editor');
    const switchBackToA = await api('PATCH', `/calendar/${swapEntry.json.id}`, tempMember.token, {
      outfit_id: outfitAId,
      item_ids: [gAId],
    });
    assert.equal(switchBackToA.status, 200);
    assert.equal(Boolean(switchBackToA.json.wearCountSkipped), false);
    assert.equal(Number((await readGarment(gAId)).wear_count), 1);
    assert.equal(Number((await readOutfit(outfitAId)).wear_count), 1);
    assert.equal(Number((await readGarment(gBId)).wear_count), 0);
    assert.equal(Number((await readOutfit(outfitBId)).wear_count), 0);
    assert.deepEqual(await readCounted(swapEntry.json.id), [
      { g: gAId, d: '2026-12-16' },
      { o: outfitAId, d: '2026-12-16' },
    ]);

    // 2. Account deletion cascades personal garment credits and leaves surviving garment/outfit credits with no closet or member column
    await db
      .prepare(
        `INSERT INTO wear_credits (garment_id, outfit_id, worn_date, credit_count)
         VALUES (?, NULL, '2026-12-10', 1)`
      )
      .run(gBId);
    const delAccount = await api('DELETE', '/auth/account', tempMember.token, {
      confirmPermanentDelete: true, expectedMemberId: tempMember.id,
    });
    assert.equal(delAccount.status, 200);

    const personalCreditsAfterDel = (await db
      .prepare('SELECT COUNT(*) AS cnt FROM wear_credits WHERE garment_id = ? OR outfit_id = ?')
      .get(gBId, outfitBId)) as { cnt: number };
    assert.equal(Number(personalCreditsAfterDel.cnt), 0);

    const keptOwnerCredits = (await db
      .prepare(
        `SELECT * FROM wear_credits WHERE (garment_id = ? OR outfit_id = ?) AND worn_date = '2026-12-16'`
      )
      .all(gAId, outfitAId)) as Array<{
      garment_id: number | null;
      outfit_id: number | null;
      worn_date: string;
      credit_count: number;
    }>;
    assert.equal(keptOwnerCredits.length, 2);
    for (const row of keptOwnerCredits) {
      assert.equal(Number(row.credit_count), 1);
      assert.deepEqual(
        Object.keys(row).sort(),
        ['created_at', 'credit_count', 'garment_id', 'id', 'outfit_id', 'worn_date']
      );
    }
    const lifeAfterMemberDel = await api('GET', `/garments/${gAId}/life`, owner.token);
    assert.equal((lifeAfterMemberDel.json.wear as { days: number; lastDate: string | null }).days, 1);
    assert.equal((lifeAfterMemberDel.json.wear as { days: number; lastDate: string | null }).lastDate, '2026-12-16');

    // 3. New member normal flow unchanged (create -> edit date -> planned -> worn -> delete)
    const normalMember = await createMember('ac5_normal', 'ac5_normal@example.com');
    const gNCreated = await api('POST', '/garments', normalMember.token, {
      closet_owner: normalMember.defaultCloset,
      name: 'AC5 기본 니트',
      category: 'top',
      subcategory: 'knit',
      color_name: '베이지',
      color_hex: '#D8CFC4',
    });
    assert.equal(gNCreated.status, 201);
    const gNId = Number((gNCreated.json.garment as { id: number }).id);
    const oNCreated = await api('POST', '/outfits', normalMember.token, {
      closet_owner: normalMember.defaultCloset,
      title: 'AC5 기본 코디',
      item_ids: [gNId],
    });
    assert.equal(oNCreated.status, 201);
    const oNId = Number(oNCreated.json.id);

    const nCreate = await api('POST', '/calendar', normalMember.token, {
      closet_owner: normalMember.defaultCloset,
      worn_date: '2026-12-12',
      status: 'worn',
      outfit_id: oNId,
      item_ids: [gNId],
    });
    assert.equal(nCreate.status, 201);
    assert.equal(Boolean(nCreate.json.wearCountSkipped), false);
    assert.equal(Number((await readGarment(gNId)).wear_count), 1);
    assert.equal((await readGarment(gNId)).last_worn_date, '2026-12-12');
    assert.equal(Number((await readOutfit(oNId)).wear_count), 1);
    assert.deepEqual(await readCounted(nCreate.json.id), [
      { g: gNId, d: '2026-12-12' },
      { o: oNId, d: '2026-12-12' },
    ]);

    const nMove = await api('PATCH', `/calendar/${nCreate.json.id}`, normalMember.token, {
      worn_date: '2026-12-15',
    });
    assert.equal(nMove.status, 200);
    assert.equal(Number((await readGarment(gNId)).wear_count), 1);
    assert.equal((await readGarment(gNId)).last_worn_date, '2026-12-15');
    assert.equal(Number((await readOutfit(oNId)).wear_count), 1);
    assert.deepEqual(await readCounted(nCreate.json.id), [
      { g: gNId, d: '2026-12-15' },
      { o: oNId, d: '2026-12-15' },
    ]);

    const nPlanned = await api('PATCH', `/calendar/${nCreate.json.id}`, normalMember.token, {
      status: 'planned',
    });
    assert.equal(nPlanned.status, 200);
    assert.equal(Number((await readGarment(gNId)).wear_count), 0);
    assert.equal((await readGarment(gNId)).last_worn_date, null);
    assert.equal(Number((await readOutfit(oNId)).wear_count), 0);
    assert.deepEqual(await readCounted(nCreate.json.id), []);

    const nWornAgain = await api('PATCH', `/calendar/${nCreate.json.id}`, normalMember.token, {
      status: 'worn',
    });
    assert.equal(nWornAgain.status, 200);
    assert.equal(Number((await readGarment(gNId)).wear_count), 1);
    assert.equal((await readGarment(gNId)).last_worn_date, '2026-12-15');
    assert.equal(Number((await readOutfit(oNId)).wear_count), 1);

    const nDel = await api('DELETE', `/calendar/${nCreate.json.id}`, normalMember.token);
    assert.equal(nDel.status, 200);
    assert.equal(Boolean(nDel.json.wearCountSkipped), false);
    assert.equal(Number((await readGarment(gNId)).wear_count), 0);
    assert.equal((await readGarment(gNId)).last_worn_date, null);
    assert.equal(Number((await readOutfit(oNId)).wear_count), 0);
    const nCredits = (await db
      .prepare('SELECT COUNT(*) AS cnt FROM wear_credits WHERE garment_id = ? OR outfit_id = ?')
      .get(gNId, oNId)) as { cnt: number };
    assert.equal(Number(nCredits.cnt), 0);
  });

  it('keeps wear credits with a reclaimed garment after old closet purge and removes them only on hard delete', async () => {
    const tempOwner = await createMember('ac6_owner', 'ac6_owner@example.com');
    const reclaimer = await createMember('ac6_reclaimer', 'ac6_reclaimer@example.com');
    const logger = await createMember('ac6_logger', 'ac6_logger@example.com');

    const tempShared = await api('POST', '/closets', tempOwner.token, { name: 'AC6 임시 공유 옷장' });
    assert.equal(tempShared.status, 201);
    const tempClosetKey = String((tempShared.json.closet as { closetKey: string }).closetKey);
    await joinSharedCloset(tempOwner, reclaimer, tempClosetKey);
    await setSharedRole(reclaimer.id, tempClosetKey, 'editor');
    await joinSharedCloset(tempOwner, logger, tempClosetKey);
    await setSharedRole(logger.id, tempClosetKey, 'editor');

    const movedGarmentRes = await api('POST', '/garments', reclaimer.token, {
      closet_owner: tempClosetKey,
      name: 'AC6 이동 코트',
      category: 'outer',
      subcategory: 'coat',
      color_name: '블랙',
      color_hex: '#1C1C1E',
      ownership_scope: 'personal',
    });
    assert.equal(movedGarmentRes.status, 201);
    const movedGarmentId = Number((movedGarmentRes.json.garment as { id: number }).id);

    const movedOutfitRes = await api('POST', '/outfits', reclaimer.token, {
      closet_owner: tempClosetKey,
      title: 'AC6 삭제 검증 코디',
      item_ids: [movedGarmentId],
    });
    assert.equal(movedOutfitRes.status, 201);
    const movedOutfitId = Number(movedOutfitRes.json.id);

    const logRes = await api('POST', '/calendar', logger.token, {
      closet_owner: logger.defaultCloset,
      worn_date: '2026-12-11',
      status: 'worn',
      outfit_id: movedOutfitId,
      item_ids: [movedGarmentId],
    });
    assert.equal(logRes.status, 201);

    // Demote logger to viewer and delete the entry so credits move into wear_credits
    await setSharedRole(logger.id, tempClosetKey, 'viewer');
    const delLogRes = await api('DELETE', `/calendar/${logRes.json.id}`, logger.token);
    assert.equal(delLogRes.status, 200);
    assert.equal(delLogRes.json.wearCountSkipped, true);

    // Reclaimer leaves with reclaimOwnedItems: true -> garment moves to reclaimer's personal closet
    const reclaimLeave = await api('POST', `/closets/${tempClosetKey}/leave`, reclaimer.token, {
      reclaimOwnedItems: true,
    });
    assert.equal(reclaimLeave.status, 200);
    const movedRow = (await db
      .prepare('SELECT closet_owner, wear_count FROM garments WHERE id = ?')
      .get(movedGarmentId)) as { closet_owner: string; wear_count: number };
    assert.equal(movedRow.closet_owner, reclaimer.defaultCloset);
    assert.equal(Number(movedRow.wear_count), 1);

    // Logger leaves and tempOwner deletes their account -> old shared closet is emptied and purged
    const loggerLeave = await api('POST', `/closets/${tempClosetKey}/leave`, logger.token, {
      reclaimOwnedItems: false,
    });
    assert.equal(loggerLeave.status, 200);
    const purgeOwner = await api('DELETE', '/auth/account', tempOwner.token, {
      confirmPermanentDelete: true, expectedMemberId: tempOwner.id,
    });
    assert.equal(purgeOwner.status, 200);

    // Purging the old closet deletes the outfit that stayed behind (and cascades its credit),
    // while the moved garment and its credit survive with matching wear_count and summary
    const outfitCreditsAfterPurge = (await db
      .prepare('SELECT COUNT(*) AS cnt FROM wear_credits WHERE outfit_id = ?')
      .get(movedOutfitId)) as { cnt: number };
    assert.equal(Number(outfitCreditsAfterPurge.cnt), 0);

    const movedCreditsAfterPurge = (await db
      .prepare('SELECT COUNT(*) AS cnt FROM wear_credits WHERE garment_id = ?')
      .get(movedGarmentId)) as { cnt: number };
    assert.equal(Number(movedCreditsAfterPurge.cnt), 1);

    const lifeAfterPurge = await api('GET', `/garments/${movedGarmentId}/life`, reclaimer.token);
    assert.equal(lifeAfterPurge.status, 200);
    assert.equal((lifeAfterPurge.json.wear as { days: number; logs: number; firstDate: string | null }).days, 1);
    assert.equal((lifeAfterPurge.json.wear as { days: number; logs: number; firstDate: string | null }).logs, 1);
    assert.equal((lifeAfterPurge.json.wear as { days: number; logs: number; firstDate: string | null }).firstDate, '2026-12-11');

    // Soft delete keeps credits
    const softDel = await api('PATCH', `/garments/${movedGarmentId}`, reclaimer.token, {
      status: 'donated',
    });
    assert.equal(softDel.status, 200);
    const creditsAfterSoftDel = (await db
      .prepare('SELECT COUNT(*) AS cnt FROM wear_credits WHERE garment_id = ?')
      .get(movedGarmentId)) as { cnt: number };
    assert.equal(Number(creditsAfterSoftDel.cnt), 1);

    // Hard delete cascades and leaves no credit behind
    const hardDel = await api('DELETE', `/garments/${movedGarmentId}`, reclaimer.token);
    assert.equal(hardDel.status, 200);
    const creditsAfterHardDel = (await db
      .prepare('SELECT COUNT(*) AS cnt FROM wear_credits WHERE garment_id = ?')
      .get(movedGarmentId)) as { cnt: number };
    assert.equal(Number(creditsAfterHardDel.cnt), 0);
  });

  it('requires a signed link or matching signed-in member to unsubscribe and sends neutral responses otherwise', async (t) => {
    const victimEmail = 'victim-nl@example.com';
    const unknownEmail = 'unknown-nl@example.com';
    const prevResend = process.env.RESEND_API_KEY;
    const prevSecret = process.env.NEWSLETTER_UNSUBSCRIBE_SECRET;
    const secret = 'test-unsub-signing-secret-123456';
    process.env.NEWSLETTER_UNSUBSCRIBE_SECRET = secret;
    delete process.env.RESEND_API_KEY;

    t.after(() => {
      if (prevResend === undefined) delete process.env.RESEND_API_KEY;
      else process.env.RESEND_API_KEY = prevResend;
      if (prevSecret === undefined) delete process.env.NEWSLETTER_UNSUBSCRIBE_SECRET;
      else process.env.NEWSLETTER_UNSUBSCRIBE_SECRET = prevSecret;
    });

    await db
      .prepare(
        `INSERT INTO newsletter_subscribers (email, lang, source, status, verified_at)
         VALUES (?, 'ko', 'site_modal', 'subscribed', '2026-01-01 00:00:00')`
      )
      .run(victimEmail);
    await db
      .prepare(
        `INSERT INTO newsletter_subscribers (email, lang, source, status, verified_at)
         VALUES (?, 'ko', 'site_modal', 'subscribed', '2026-01-01 00:00:00')`
      )
      .run(member.email);

    // 1. Without RESEND_API_KEY: identical neutral response pointing to mail link
    const pubSub = await api('POST', '/newsletter/unsubscribe', undefined, { email: victimEmail });
    const pubUnk = await api('POST', '/newsletter/unsubscribe', undefined, { email: unknownEmail });
    assert.equal(pubSub.status, 200);
    assert.equal(pubUnk.status, 200);
    assert.deepEqual(pubSub.json, pubUnk.json);
    assert.equal(pubSub.json.status, 'link_required');

    // Another signed-in member and site_demo cannot unsubscribe victimEmail
    const otherMemberTry = await api('POST', '/newsletter/unsubscribe', member.token, { email: victimEmail });
    assert.equal(otherMemberTry.status, 200);
    assert.equal(otherMemberTry.json.status, 'link_required');
    const demoTry = await api('POST', '/newsletter/unsubscribe', siteDemoToken, { email: victimEmail });
    assert.equal(demoTry.status, 200);
    assert.equal(demoTry.json.status, 'link_required');

    const stillSub = (await db
      .prepare('SELECT status FROM newsletter_subscribers WHERE email = ?')
      .get(victimEmail)) as { status: string };
    assert.equal(stillSub.status, 'subscribed');

    // 2. Signed-in member CAN unsubscribe their own address
    const selfUnsub = await api('POST', '/newsletter/unsubscribe', member.token, { email: member.email });
    assert.equal(selfUnsub.status, 200);
    assert.equal(selfUnsub.json.status, 'unsubscribed');
    const selfRow = (await db
      .prepare('SELECT status FROM newsletter_subscribers WHERE email = ?')
      .get(member.email)) as { status: string };
    assert.equal(selfRow.status, 'unsubscribed');

    // 3. Invalid, legacy v1, and wrong-purpose signatures return 401 and leave row untouched
    const badSig = await api('POST', '/newsletter/unsubscribe', undefined, {
      email: victimEmail,
      sig: '0'.repeat(64),
    });
    assert.equal(badSig.status, 401);
    assert.equal(badSig.json.code, 'INVALID_UNSUBSCRIBE_SIGNATURE');
    const legacyTs = Date.now() - 400 * 24 * 60 * 60 * 1000;
    const legacyV1Sig = crypto
      .createHmac('sha256', secret)
      .update(`ainvtry-nl-unsub-v1:${legacyTs}:${victimEmail}`)
      .digest('hex');
    const legacyRes = await api('POST', '/newsletter/unsubscribe', undefined, {
      email: victimEmail,
      ts: legacyTs,
      sig: legacyV1Sig,
    });
    assert.equal(legacyRes.status, 401);
    const wrongPurposeSig = crypto
      .createHmac('sha256', secret)
      .update(`ainvtry-nl-unsub-v2:other_purpose:${victimEmail}`)
      .digest('hex');
    const wrongPurposeRes = await api('POST', '/newsletter/unsubscribe', undefined, {
      email: victimEmail,
      sig: wrongPurposeSig,
    });
    assert.equal(wrongPurposeRes.status, 401);

    // 4. With mail delivery configured: isolated router sends no-expiry signed link email only to registered address, rate-limited, neutral 202 for all
    process.env.RESEND_API_KEY = ['stub', 'nl', 'unsub', 'key'].join('-');
    const sentMails: Array<{
      to: string[];
      html: string;
      text: string;
      headers?: Record<string, string>;
    }> = [];
    const fakeFetch: typeof fetch = async (_input, init) => {
      sentMails.push(
        JSON.parse(String(init?.body || '{}')) as {
          to: string[];
          html: string;
          text: string;
          headers?: Record<string, string>;
        }
      );
      return new Response(JSON.stringify({ id: `mail_${sentMails.length}` }), { status: 200 });
    };
    const buckets = new Map<string, { count: number }>();
    const mailApp = express();
    mailApp.use(express.json());
    const mailRouter = express.Router();
    newsletterRoutesMod.registerNewsletterRoutes(mailRouter, {
      checkRateLimit: (key: string, max: number) => {
        const entry = buckets.get(key) || { count: 0 };
        if (entry.count >= max) return { allowed: false, remaining: 0, retryAfterSec: 60 };
        entry.count += 1;
        buckets.set(key, entry);
        return { allowed: true, remaining: max - entry.count, retryAfterSec: 0 };
      },
      MAX_NEWSLETTER_SUBSCRIBES_PER_WINDOW: 30,
      peekRateLimitBlocked: () => ({ blocked: false, retryAfterSec: 0 }),
      timingSafeStringEquals: (a: string, b: string) => {
        const bufA = Buffer.from(a, 'utf8');
        const bufB = Buffer.from(b, 'utf8');
        return bufA.length > 0 && bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
      },
      rateBuckets: new Map(),
      isDevOtpPreviewAllowed: () => false,
      options: { newsletterFetchImpl: fakeFetch },
    });
    mailApp.use('/api', mailRouter);
    const mailSrv = await new Promise<ReturnType<typeof mailApp.listen>>((resolve) => {
      const s = mailApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    t.after(() => new Promise<void>((resolve) => mailSrv.close(() => resolve())));
    const mailPort = (mailSrv.address() as AddressInfo).port;

    const reqUnsub = async (payload: Record<string, unknown>) => {
      const r = await fetch(`http://127.0.0.1:${mailPort}/api/newsletter/unsubscribe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      return { status: r.status, json: (await r.json()) as Record<string, unknown> };
    };

    const mUnknown = await reqUnsub({ email: unknownEmail });
    const mKnown = await reqUnsub({ email: victimEmail });
    assert.equal(mUnknown.status, 202);
    assert.equal(mKnown.status, 202);
    assert.deepEqual(mKnown.json, mUnknown.json);
    assert.equal(mKnown.json.status, 'confirmation_requested');
    assert.equal(
      mKnown.json.message,
      '요청을 받았어요. 이 주소로 소식을 받고 있다면 확인 메일이 갑니다. 몇 분 안에 오지 않으면 다시 눌러 주세요.'
    );

    // Trigger rate limit cap (3 mails per target address) while keeping identical 202 response
    await reqUnsub({ email: victimEmail });
    await reqUnsub({ email: victimEmail });
    const mRateLimited = await reqUnsub({ email: victimEmail });
    assert.equal(mRateLimited.status, 202);
    assert.deepEqual(mRateLimited.json, mUnknown.json);

    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(sentMails.length, 3);
    assert.deepEqual(sentMails[0].to, [victimEmail]);

    // Extract no-expiry signed link (and List-Unsubscribe header) from mail and confirm unsubscribe succeeds
    assert.equal(sentMails[0].headers?.['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
    assert.ok(!sentMails[0].text.includes('ts='));
    const linkMatch = sentMails[0].text.match(/sig=([a-f0-9]{64})/i);
    assert.ok(linkMatch, 'Expected signed sig parameter without expiry in email link');
    assert.equal(
      linkMatch[1],
      newsletterRoutesMod.signNewsletterUnsubscribe(victimEmail, secret)
    );
    const confirmRes = await reqUnsub({
      email: victimEmail,
      sig: linkMatch[1],
    });
    assert.equal(confirmRes.status, 200);
    assert.equal(confirmRes.json.status, 'unsubscribed');
    const afterConfirm = (await db
      .prepare('SELECT status FROM newsletter_subscribers WHERE email = ?')
      .get(victimEmail)) as { status: string };
    assert.equal(afterConfirm.status, 'unsubscribed');
  });
});

// API tests for hiding unreadable calendar garment ids across reads, edits, export, and departures.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-calendar-hidden-ids-test-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'test-calendar-hidden-ids.db');
process.env.NODE_ENV = 'test';
delete process.env.ADMIN_INITIAL_PASSWORD;
delete process.env.SITE_DEMO_PASSWORD;

const [{ default: express }, { createApiRouter }, dbMod, closetServiceMod] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
  import('../../server/closetService.js'),
]);

interface UserCtx {
  id: number;
  username: string;
  token: string;
  defaultCloset: string;
  row: Record<string, unknown>;
}

interface DbStatement {
  get: (...params: unknown[]) => Promise<Record<string, unknown> | undefined>;
  all: (...params: unknown[]) => Promise<Array<Record<string, unknown>>>;
  run: (...params: unknown[]) => Promise<{ changes: number; lastInsertRowid: number }>;
}

interface DbLike {
  prepare: (sql: string) => DbStatement;
}

interface ApiResp {
  status: number;
  json: Record<string, unknown>;
}

interface CountedWearEntry {
  g?: number;
  o?: number;
  d: string;
}

interface CalendarLogResp {
  id: number;
  closet_owner: string;
  worn_date: string;
  outfit_id?: number | null;
  hidden_outfit?: boolean;
  item_ids: number[];
  items?: Array<{ id: number; name?: string; image_url?: string }>;
  counted_wears?: string | null;
  hidden_item_count?: number;
  change_mark?: string;
  note?: string;
  status?: string;
}

const db = dbMod.default as unknown as DbLike;
const { leaveSharedCloset } = closetServiceMod;

function parseCounted(raw: string | null | undefined): CountedWearEntry[] {
  if (!raw) return [];
  return JSON.parse(raw) as CountedWearEntry[];
}

describe('Calendar hidden garment ids in shared closets', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  let adminToken = '';
  let owner!: UserCtx;
  let secondMember!: UserCtx;
  let soloHost!: UserCtx;
  let departedMember!: UserCtx;

  async function api(
    method: string,
    url: string,
    token?: string,
    body?: unknown
  ): Promise<ApiResp> {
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

  async function createUser(username: string): Promise<UserCtx> {
    const password = 'CalHiddenUser123!';
    const created = await api('POST', '/admin/users', adminToken, {
      username,
      password,
      displayName: username,
      role: 'member',
    });
    assert.equal(created.status, 201);
    const login = await api('POST', '/auth/login', undefined, { username, password });
    assert.equal(login.status, 200);
    const user = login.json.user as { id: number; defaultCloset: string };
    const row = await db.prepare('SELECT * FROM users WHERE id = ?').get(Number(user.id));
    assert.ok(row);
    return {
      id: Number(user.id),
      username,
      token: String(login.json.token || ''),
      defaultCloset: user.defaultCloset,
      row,
    };
  }

  async function inviteAndAccept(
    host: UserCtx,
    guest: UserCtx,
    closetKey: string
  ): Promise<void> {
    const invite = await api('POST', '/closets/invitations', host.token, {
      closetKey,
      mode: 'invite',
      channel: 'link',
    });
    assert.equal(invite.status, 201);
    const rawToken = decodeURIComponent(
      String(invite.json.invitePath || '').split('/invite/')[1] || ''
    );
    const accept = await api('POST', `/closets/invitations/${rawToken}/accept`, guest.token);
    assert.equal(accept.status, 200);
  }

  async function createSharedCloset(host: UserCtx, guest: UserCtx, name: string): Promise<string> {
    const created = await api('POST', '/closets', host.token, { name });
    assert.equal(created.status, 201);
    const closetKey = String((created.json.closet as { closetKey: string }).closetKey);
    await inviteAndAccept(host, guest, closetKey);
    return closetKey;
  }

  async function createGarment(
    closetOwner: string,
    name: string,
    token: string
  ): Promise<number> {
    const res = await api('POST', '/garments', token, {
      closet_owner: closetOwner,
      name,
      category: 'top',
      subcategory: 'shirt',
      color_name: '화이트',
      color_hex: '#F2F1EC',
      fabric: 'cotton',
    });
    assert.equal(res.status, 201);
    return Number((res.json.garment as { id: number }).id);
  }

  async function getGarmentWearStats(
    garmentId: number
  ): Promise<{ wearCount: number; lastWornDate: string | null }> {
    const row = await db
      .prepare('SELECT wear_count, last_worn_date FROM garments WHERE id = ?')
      .get(garmentId);
    assert.ok(row);
    return {
      wearCount: Number(row.wear_count || 0),
      lastWornDate: row.last_worn_date ? String(row.last_worn_date) : null,
    };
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

    owner = await createUser('cal_hid_owner');
    secondMember = await createUser('cal_hid_member');
    soloHost = await createUser('cal_hid_solo_host');
    departedMember = await createUser('cal_hid_departed');
  });

  after(async () => {
    if (server) await new Promise<void>((resolve) => server?.close(() => resolve()));
    if (typeof (dbMod as Record<string, unknown>).closeAndFlushDatabase === 'function') {
      (dbMod as { closeAndFlushDatabase: () => void }).closeAndFlushDatabase();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('hides private garment ids in calendar, export, and statistics while keeping owner reads and wear counts intact', async () => {
    const sharedKey = await createSharedCloset(owner, secondMember, 'Shared Calendar Closet');
    const privateName = '비밀 개인 자켓';
    const privateImg = '/uploads/cal-hid-owner-private.png';
    const ownerPrivateId = await createGarment(owner.defaultCloset, privateName, owner.token);
    await db.prepare('UPDATE garments SET image_url = ? WHERE id = ?').run(privateImg, ownerPrivateId);

    const sharedVisibleId = await createGarment(sharedKey, '함께 보는 셔츠', owner.token);
    const secondVisibleId = await createGarment(sharedKey, '추가할 니트', secondMember.token);

    const ownerOutfitIns = await db
      .prepare(
        `INSERT INTO outfits (closet_owner, title, item_ids, includes_wishlist)
         VALUES (?, '개인 코디', ?, 0)`
      )
      .run(owner.defaultCloset, JSON.stringify([ownerPrivateId]));
    const ownerOutfitId = Number(ownerOutfitIns.lastInsertRowid);

    const createLog = await api('POST', '/calendar', owner.token, {
      closet_owner: sharedKey,
      worn_date: '2026-12-10',
      item_ids: [sharedVisibleId, ownerPrivateId],
      status: 'worn',
      note: '함께 기록한 날',
    });
    assert.equal(createLog.status, 201);
    const logId = Number(createLog.json.id);

    // Attach an owner-only outfit credit to verify {o, d} entries are also filtered.
    const existingCounted = parseCounted(
      String(
        (await db.prepare('SELECT counted_wears FROM wear_logs WHERE id = ?').get(logId))
          ?.counted_wears || '[]'
      )
    );
    existingCounted.push({ o: ownerOutfitId, d: '2026-12-10' });
    await db
      .prepare('UPDATE wear_logs SET counted_wears = ? WHERE id = ?')
      .run(JSON.stringify(existingCounted), logId);

    const initialOwnerStats = await getGarmentWearStats(ownerPrivateId);
    assert.equal(initialOwnerStats.wearCount, 1);
    assert.equal(initialOwnerStats.lastWornDate, '2026-12-10');

    // Owner sees all ids and no hidden_item_count.
    const ownerCalRes = await api(
      'GET',
      `/calendar?closet=${encodeURIComponent(sharedKey)}`,
      owner.token
    );
    assert.equal(ownerCalRes.status, 200);
    const ownerLog = (ownerCalRes.json.logs as CalendarLogResp[]).find((l) => l.id === logId);
    assert.ok(ownerLog);
    assert.deepEqual([...ownerLog.item_ids].sort((a, b) => a - b), [
      ownerPrivateId,
      sharedVisibleId,
    ].sort((a, b) => a - b));
    assert.equal(ownerLog.hidden_item_count, undefined);
    const ownerCounted = parseCounted(ownerLog.counted_wears);
    assert.ok(ownerCounted.some((c) => c.g === ownerPrivateId));
    assert.ok(ownerCounted.some((c) => c.g === sharedVisibleId));
    assert.ok(ownerCounted.some((c) => c.o === ownerOutfitId));

    // Second member sees none of the private ids in calendar and gets hidden_item_count: 1.
    const memberCalRes = await api(
      'GET',
      `/calendar?closet=${encodeURIComponent(sharedKey)}`,
      secondMember.token
    );
    assert.equal(memberCalRes.status, 200);
    const memberLog = (memberCalRes.json.logs as CalendarLogResp[]).find((l) => l.id === logId);
    assert.ok(memberLog);
    assert.deepEqual(memberLog.item_ids, [sharedVisibleId]);
    assert.equal(memberLog.hidden_item_count, 1);
    assert.ok(!(memberLog.items || []).some((it) => Number(it.id) === ownerPrivateId));
    const memberCounted = parseCounted(memberLog.counted_wears);
    assert.ok(!memberCounted.some((c) => c.g === ownerPrivateId));
    assert.ok(!memberCounted.some((c) => c.o === ownerOutfitId));
    assert.ok(memberCounted.some((c) => c.g === sharedVisibleId));
    assert.ok(!JSON.stringify(memberLog).includes(privateName));
    assert.ok(!JSON.stringify(memberLog).includes(privateImg));

    // Second member sees no private ids in statistics or garment life summary.
    const analyticsRes = await api(
      'GET',
      `/analytics?closet=${encodeURIComponent(sharedKey)}`,
      secondMember.token
    );
    assert.equal(analyticsRes.status, 200);
    const rankedIds = [
      ...((analyticsRes.json.cpwRanking as Array<{ id: number }>) || []),
      ...((analyticsRes.json.bestValueItems as Array<{ id: number }>) || []),
      ...((analyticsRes.json.sleepingItems as Array<{ id: number }>) || []),
      ...((analyticsRes.json.sleepingGarments as Array<{ id: number }>) || []),
    ].map((g) => Number(g.id));
    assert.ok(!rankedIds.includes(ownerPrivateId));

    const lifeRes = await api('GET', `/garments/${sharedVisibleId}/life`, secondMember.token);
    assert.equal(lifeRes.status, 200);
    assert.deepEqual(Object.keys((lifeRes.json.wear as Record<string, unknown>) || {}).sort(), [
      'days',
      'firstDate',
      'lastDate',
      'logs',
    ]);

    // Second member export omits private garment ids from wearLogs (including shared default closet case).
    const sharedDefaultHost = await createUser('cal_hid_def_host');
    await inviteAndAccept(sharedDefaultHost, owner, sharedDefaultHost.defaultCloset);
    const ownerMovedInHostDefault = await createGarment(
      sharedDefaultHost.defaultCloset,
      '상대 소유 공유 옷',
      owner.token
    );
    const exportLogIns = await db
      .prepare(
        `INSERT INTO wear_logs (closet_owner, worn_date, item_ids, counted_wears, note, status)
         VALUES (?, '2026-12-11', ?, ?, '내보내기 확인', 'worn')`
      )
      .run(
        sharedDefaultHost.defaultCloset,
        JSON.stringify([ownerPrivateId, ownerMovedInHostDefault]),
        JSON.stringify([
          { g: ownerPrivateId, d: '2026-12-11' },
          { g: ownerMovedInHostDefault, d: '2026-12-11' },
        ])
      );
    const exportLogId = Number(exportLogIns.lastInsertRowid);

    const memberExportRes = await api('GET', '/account/export', secondMember.token);
    assert.equal(memberExportRes.status, 200);
    const memberBackup = memberExportRes.json.backup as {
      wearLogs: CalendarLogResp[];
      garments: Array<{ id: number }>;
    };
    assert.ok(!memberBackup.garments.some((g) => Number(g.id) === ownerPrivateId));
    assert.ok(!memberBackup.wearLogs.some((l) => l.item_ids.includes(ownerPrivateId)));

    const hostExportRes = await api('GET', '/account/export', sharedDefaultHost.token);
    assert.equal(hostExportRes.status, 200);
    const hostBackup = hostExportRes.json.backup as { wearLogs: CalendarLogResp[] };
    const hostExportLog = hostBackup.wearLogs.find((l) => l.id === exportLogId);
    assert.ok(hostExportLog);
    assert.deepEqual(hostExportLog.item_ids, []);
    assert.equal(hostExportLog.hidden_item_count, 2);
    assert.deepEqual(parseCounted(hostExportLog.counted_wears), []);

    // Second member edits note only (no item_ids).
    const notePatch = await api('PATCH', `/calendar/${logId}`, secondMember.token, {
      note: '메모만 수정',
    });
    assert.equal(notePatch.status, 200);
    const notePatchLog = notePatch.json.log as CalendarLogResp;
    assert.deepEqual(notePatchLog.item_ids, [sharedVisibleId]);
    assert.equal(notePatchLog.hidden_item_count, 1);
    assert.ok(!parseCounted(notePatchLog.counted_wears).some((c) => c.g === ownerPrivateId));

    // Old client without keep_unreadable_items adds a visible piece.
    const oldClientAdd = await api('PATCH', `/calendar/${logId}`, secondMember.token, {
      item_ids: [sharedVisibleId, secondVisibleId],
    });
    assert.equal(oldClientAdd.status, 200);
    const addLog = oldClientAdd.json.log as CalendarLogResp;
    assert.deepEqual([...addLog.item_ids].sort((a, b) => a - b), [
      secondVisibleId,
      sharedVisibleId,
    ].sort((a, b) => a - b));
    assert.equal(addLog.hidden_item_count, 1);
    assert.ok(!parseCounted(addLog.counted_wears).some((c) => c.g === ownerPrivateId));
    const storedAfterAdd = await db
      .prepare('SELECT item_ids FROM wear_logs WHERE id = ?')
      .get(logId);
    assert.ok((JSON.parse(String(storedAfterAdd?.item_ids || '[]')) as number[]).includes(ownerPrivateId));

    // Old client without keep_unreadable_items removes one visible piece.
    const oldClientRemoveOne = await api('PATCH', `/calendar/${logId}`, secondMember.token, {
      item_ids: [sharedVisibleId],
    });
    assert.equal(oldClientRemoveOne.status, 200);
    const removeOneLog = oldClientRemoveOne.json.log as CalendarLogResp;
    assert.deepEqual(removeOneLog.item_ids, [sharedVisibleId]);
    assert.equal(removeOneLog.hidden_item_count, 1);
    const storedAfterRemoveOne = await db
      .prepare('SELECT item_ids FROM wear_logs WHERE id = ?')
      .get(logId);
    assert.ok(
      (JSON.parse(String(storedAfterRemoveOne?.item_ids || '[]')) as number[]).includes(
        ownerPrivateId
      )
    );

    // Old client without keep_unreadable_items removes all visible pieces; hidden id stays.
    const oldClientRemoveAll = await api('PATCH', `/calendar/${logId}`, secondMember.token, {
      item_ids: [],
    });
    assert.equal(oldClientRemoveAll.status, 200);
    const removeAllLog = oldClientRemoveAll.json.log as CalendarLogResp;
    assert.deepEqual(removeAllLog.item_ids, []);
    assert.equal(removeAllLog.hidden_item_count, 1);
    assert.ok(!parseCounted(removeAllLog.counted_wears).some((c) => c.g === ownerPrivateId));
    const storedAfterRemoveAll = await db
      .prepare('SELECT item_ids FROM wear_logs WHERE id = ?')
      .get(logId);
    assert.deepEqual(JSON.parse(String(storedAfterRemoveAll?.item_ids || '[]')), [ownerPrivateId]);

    // A cached older client sending back an already-stored hidden id keeps it without error.
    const resendStoredHidden = await api('PATCH', `/calendar/${logId}`, secondMember.token, {
      item_ids: [sharedVisibleId, ownerPrivateId],
    });
    assert.equal(resendStoredHidden.status, 200);
    const resendStoredLog = resendStoredHidden.json.log as CalendarLogResp;
    assert.deepEqual(resendStoredLog.item_ids, [sharedVisibleId]);
    assert.equal(resendStoredLog.hidden_item_count, 1);
    const storedAfterResend = await db
      .prepare('SELECT item_ids FROM wear_logs WHERE id = ?')
      .get(logId);
    assert.ok(
      (JSON.parse(String(storedAfterResend?.item_ids || '[]')) as number[]).includes(ownerPrivateId)
    );

    // Explicitly sending an out-of-reach id that is NOT in the row is dropped like a missing id.
    const otherPrivateId = await createGarment(owner.defaultCloset, '다른 개인 니트', owner.token);
    const spoofPatch = await api('PATCH', `/calendar/${logId}`, secondMember.token, {
      item_ids: [sharedVisibleId, otherPrivateId],
    });
    assert.equal(spoofPatch.status, 200);
    const spoofPatchLog = spoofPatch.json.log as CalendarLogResp;
    assert.deepEqual(spoofPatchLog.item_ids, [sharedVisibleId]);
    assert.equal(spoofPatchLog.hidden_item_count, 1);
    assert.ok(!(spoofPatchLog.items || []).some((it) => Number(it.id) === otherPrivateId));
    assert.ok(!parseCounted(spoofPatchLog.counted_wears).some((c) => c.g === otherPrivateId));
    assert.ok(!JSON.stringify(spoofPatch.json).includes('다른 개인 니트'));
    const storedAfterSpoof = await db
      .prepare('SELECT item_ids, counted_wears FROM wear_logs WHERE id = ?')
      .get(logId);
    const storedAfterSpoofIds = JSON.parse(String(storedAfterSpoof?.item_ids || '[]')) as number[];
    assert.ok(storedAfterSpoofIds.includes(sharedVisibleId));
    assert.ok(storedAfterSpoofIds.includes(ownerPrivateId));
    assert.ok(!storedAfterSpoofIds.includes(otherPrivateId));
    assert.ok(
      !parseCounted(String(storedAfterSpoof?.counted_wears || '[]')).some(
        (c) => c.g === otherPrivateId
      )
    );
    const otherPrivateStats = await getGarmentWearStats(otherPrivateId);
    assert.equal(otherPrivateStats.wearCount, 0);
    assert.equal(otherPrivateStats.lastWornDate, null);

    // Owner wear counts stay unchanged across all second-member reads and edits.
    const statsAfterMemberEdits = await getGarmentWearStats(ownerPrivateId);
    assert.deepEqual(statsAfterMemberEdits, initialOwnerStats);

    // Owner removes the hidden private garment from the entry.
    const ownerRemove = await api('PATCH', `/calendar/${logId}`, owner.token, {
      item_ids: [sharedVisibleId],
    });
    assert.equal(ownerRemove.status, 200);
    const storedAfterOwnerRemove = await db
      .prepare('SELECT item_ids, counted_wears FROM wear_logs WHERE id = ?')
      .get(logId);
    assert.deepEqual(JSON.parse(String(storedAfterOwnerRemove?.item_ids || '[]')), [
      sharedVisibleId,
    ]);
    assert.ok(
      !parseCounted(String(storedAfterOwnerRemove?.counted_wears || '[]')).some(
        (c) => c.g === ownerPrivateId
      )
    );
    const statsAfterOwnerRemove = await getGarmentWearStats(ownerPrivateId);
    assert.equal(statsAfterOwnerRemove.wearCount, 0);
    assert.equal(statsAfterOwnerRemove.lastWornDate, null);
  });

  it('keeps departed member private ids hidden when the remaining member is alone', async () => {
    const soloSharedKey = await createSharedCloset(soloHost, departedMember, 'Solo After Leave');
    const soloVisibleId = await createGarment(soloSharedKey, '남은 멤버 옷', soloHost.token);
    const departedPrivateId = await createGarment(
      departedMember.defaultCloset,
      '떠난 멤버 개인 옷',
      departedMember.token
    );

    const logRes = await api('POST', '/calendar', departedMember.token, {
      closet_owner: soloSharedKey,
      worn_date: '2026-12-14',
      item_ids: [soloVisibleId, departedPrivateId],
      status: 'worn',
      note: '떠나기 전 기록',
    });
    assert.equal(logRes.status, 201);
    const logId = Number(logRes.json.id);

    const leaveRes = await leaveSharedCloset(db, departedMember.row, soloSharedKey);
    assert.equal(leaveRes.ok, true);

    const soloCalRes = await api(
      'GET',
      `/calendar?closet=${encodeURIComponent(soloSharedKey)}`,
      soloHost.token
    );
    assert.equal(soloCalRes.status, 200);
    const soloLog = (soloCalRes.json.logs as CalendarLogResp[]).find((l) => l.id === logId);
    assert.ok(soloLog);
    assert.deepEqual(soloLog.item_ids, [soloVisibleId]);
    assert.equal(soloLog.hidden_item_count, 1);
    assert.ok(!parseCounted(soloLog.counted_wears).some((c) => c.g === departedPrivateId));

    const soloPatch = await api('PATCH', `/calendar/${logId}`, soloHost.token, {
      item_ids: [soloVisibleId],
    });
    assert.equal(soloPatch.status, 200);
    const soloPatchLog = soloPatch.json.log as CalendarLogResp;
    assert.deepEqual(soloPatchLog.item_ids, [soloVisibleId]);
    assert.equal(soloPatchLog.hidden_item_count, 1);
    const storedAfterSoloPatch = await db
      .prepare('SELECT item_ids FROM wear_logs WHERE id = ?')
      .get(logId);
    assert.ok(
      (JSON.parse(String(storedAfterSoloPatch?.item_ids || '[]')) as number[]).includes(
        departedPrivateId
      )
    );
    const departedStats = await getGarmentWearStats(departedPrivateId);
    assert.equal(departedStats.wearCount, 1);
    assert.equal(departedStats.lastWornDate, '2026-12-14');
  });

  it('drops deleted garment ids for everyone while keeping surviving owner wear counts right', async () => {
    const survivingId = await createGarment(owner.defaultCloset, '남아 있는 셔츠', owner.token);
    const deletedId = await createGarment(owner.defaultCloset, '삭제할 바지', owner.token);

    const createRes = await api('POST', '/calendar', owner.token, {
      closet_owner: owner.defaultCloset,
      worn_date: '2026-12-12',
      item_ids: [survivingId, deletedId],
      status: 'worn',
      note: '삭제 테스트 기록',
    });
    assert.equal(createRes.status, 201);
    const logId = Number(createRes.json.id);

    const beforeDel = await getGarmentWearStats(survivingId);
    assert.equal(beforeDel.wearCount, 1);
    assert.equal(beforeDel.lastWornDate, '2026-12-12');

    const delRes = await api('DELETE', `/garments/${deletedId}`, owner.token);
    assert.equal(delRes.status, 200);

    const ownerCalRes = await api(
      'GET',
      `/calendar?closet=${encodeURIComponent(owner.defaultCloset)}`,
      owner.token
    );
    assert.equal(ownerCalRes.status, 200);
    const ownerLog = (ownerCalRes.json.logs as CalendarLogResp[]).find((l) => l.id === logId);
    assert.ok(ownerLog);
    assert.deepEqual(ownerLog.item_ids, [survivingId]);
    assert.equal(ownerLog.hidden_item_count, 1);
    assert.ok(!parseCounted(ownerLog.counted_wears).some((c) => c.g === deletedId));
    assert.ok(parseCounted(ownerLog.counted_wears).some((c) => c.g === survivingId));

    const ownerEditRes = await api('PATCH', `/calendar/${logId}`, owner.token, {
      item_ids: [survivingId],
      note: '삭제 후 수정',
    });
    assert.equal(ownerEditRes.status, 200);
    const afterEditStats = await getGarmentWearStats(survivingId);
    assert.equal(afterEditStats.wearCount, 1);
    assert.equal(afterEditStats.lastWornDate, '2026-12-12');
    const storedAfterEdit = await db
      .prepare('SELECT item_ids FROM wear_logs WHERE id = ?')
      .get(logId);
    assert.deepEqual(JSON.parse(String(storedAfterEdit?.item_ids || '[]')), [survivingId]);
  });

  it('strips reclaimed piece ids from exported outfits, packing lists, and laundry basket without deleting stored rows', async () => {
    const reclaimHost = await createUser('cal_hid_reclaim_host');
    const reclaimGuest = await createUser('cal_hid_reclaim_guest');
    await inviteAndAccept(reclaimHost, reclaimGuest, reclaimHost.defaultCloset);

    const hostPieceId = await createGarment(reclaimHost.defaultCloset, '남은 셔츠', reclaimHost.token);
    const guestRes = await api('POST', '/garments', reclaimGuest.token, {
      closet_owner: reclaimHost.defaultCloset,
      name: '돌려받는 자켓',
      category: 'outer',
      subcategory: 'jacket',
      color_name: '네이비',
      color_hex: '#1C2538',
      ownership_scope: 'personal',
    });
    assert.equal(guestRes.status, 201);
    const guestPieceId = Number((guestRes.json.garment as { id: number }).id);
    const guestImg = '/uploads/cal-hid-reclaimed-guest.png';
    await db.prepare('UPDATE garments SET image_url = ? WHERE id = ?').run(guestImg, guestPieceId);

    const outfitIns = await db
      .prepare(
        `INSERT INTO outfits (closet_owner, title, item_ids, includes_wishlist)
         VALUES (?, '반납 전 코디', ?, 0)`
      )
      .run(reclaimHost.defaultCloset, JSON.stringify([hostPieceId, guestPieceId]));
    const outfitId = Number(outfitIns.lastInsertRowid);

    const packingItems = [
      { key: `g-${guestPieceId}`, garment_id: guestPieceId, name: '돌려받는 자켓', image_url: guestImg, qty: 1 },
      { key: `g-${hostPieceId}`, garment_id: hostPieceId, name: '남은 셔츠', qty: 1 },
    ];
    const packIns = await db
      .prepare(
        `INSERT INTO packing_lists (closet_owner, title, destination, start_date, end_date, climate, items_json)
         VALUES (?, '출장 목록', '부산', '2026-12-20', '2026-12-22', 'cool', ?)`
      )
      .run(reclaimHost.defaultCloset, JSON.stringify(packingItems));
    const packingId = Number(packIns.lastInsertRowid);

    const putBasket = await api('PUT', '/laundry-basket', reclaimHost.token, {
      closet_owner: reclaimHost.defaultCloset,
      garmentIds: [hostPieceId, guestPieceId],
      lastWashedByGarmentId: {
        [String(hostPieceId)]: '2026-12-08',
        [String(guestPieceId)]: '2026-12-09',
      },
    });
    assert.equal(putBasket.status, 200);

    const leaveRes = await api(
      'POST',
      `/closets/${encodeURIComponent(reclaimHost.defaultCloset)}/leave`,
      reclaimGuest.token,
      { reclaimOwnedItems: true }
    );
    assert.equal(leaveRes.status, 200);
    const movedRow = await db
      .prepare('SELECT closet_owner FROM garments WHERE id = ?')
      .get(guestPieceId);
    assert.equal(movedRow?.closet_owner, reclaimGuest.defaultCloset);

    const exportRes = await api('GET', '/account/export', reclaimHost.token);
    assert.equal(exportRes.status, 200);
    const backup = exportRes.json.backup as {
      outfits: Array<{ id: number; item_ids: number[]; hidden_item_count?: number }>;
      packingLists: Array<{
        id: number;
        items_json: string;
        items: Array<{ key?: string; garment_id?: number; name: string; image_url?: string | null }>;
        missing_item_count?: number;
      }>;
    };

    const exportedOutfit = backup.outfits.find((o) => Number(o.id) === outfitId);
    assert.ok(exportedOutfit);
    assert.deepEqual(exportedOutfit.item_ids, [hostPieceId]);
    assert.equal(exportedOutfit.hidden_item_count, 1);

    const exportedPacking = backup.packingLists.find((p) => Number(p.id) === packingId);
    assert.ok(exportedPacking);
    assert.equal(exportedPacking.missing_item_count, 1);
    const checkItems = (
      items: Array<{ key?: string; garment_id?: number; name: string; image_url?: string | null }>
    ) => {
      assert.equal(
        items.some((it) => it.name === '돌려받는 자켓' || Number(it.garment_id) === guestPieceId),
        false
      );
      const keptItem = items.find((it) => it.name === '남은 셔츠');
      assert.ok(keptItem);
      assert.equal(Number(keptItem.garment_id), hostPieceId);
      assert.equal(keptItem.key, `g-${hostPieceId}`);
    };
    checkItems(exportedPacking.items);
    checkItems(
      JSON.parse(exportedPacking.items_json) as Array<{
        key?: string;
        garment_id?: number;
        name: string;
        image_url?: string | null;
      }>
    );

    const basketRes = await api(
      'GET',
      `/laundry-basket?closet=${encodeURIComponent(reclaimHost.defaultCloset)}`,
      reclaimHost.token
    );
    assert.equal(basketRes.status, 200);
    const basket = basketRes.json.basket as {
      garmentIds: number[];
      lastWashedByGarmentId: Record<string, string>;
    };
    assert.deepEqual(basket.garmentIds, [hostPieceId]);
    assert.deepEqual(basket.lastWashedByGarmentId, { [String(hostPieceId)]: '2026-12-08' });

    const storedBasketRow = await db
      .prepare('SELECT garment_id FROM laundry_basket_items WHERE closet_owner = ? AND garment_id = ?')
      .get(reclaimHost.defaultCloset, guestPieceId);
    assert.equal(Number(storedBasketRow?.garment_id), guestPieceId);
  });

  it('hides unreadable outfit ids in calendar and export, preserves them on PATCH, and replaces when another outfit is chosen', async () => {
    const sharedKey = await createSharedCloset(owner, secondMember, 'Hidden Outfit Shared');
    const visibleId = await createGarment(sharedKey, '코디 테스트 셔츠', owner.token);
    const privOutfitIns = await db
      .prepare(
        `INSERT INTO outfits (closet_owner, title, item_ids, includes_wishlist)
         VALUES (?, '비밀 개인 코디', '[]', 0)`
      )
      .run(owner.defaultCloset);
    const privOutfitId = Number(privOutfitIns.lastInsertRowid);
    const sharedOutfitIns = await db
      .prepare(
        `INSERT INTO outfits (closet_owner, title, item_ids, includes_wishlist)
         VALUES (?, '함께 쓰는 코디', ?, 0)`
      )
      .run(sharedKey, JSON.stringify([visibleId]));
    const sharedOutfitId = Number(sharedOutfitIns.lastInsertRowid);

    const logIns = await db
      .prepare(
        `INSERT INTO wear_logs (closet_owner, worn_date, outfit_id, item_ids, counted_wears, note, status)
         VALUES (?, '2026-12-15', ?, ?, ?, '코디 숨김 기록', 'worn')`
      )
      .run(
        sharedKey,
        privOutfitId,
        JSON.stringify([visibleId]),
        JSON.stringify([
          { g: visibleId, d: '2026-12-15' },
          { o: privOutfitId, d: '2026-12-15' },
        ])
      );
    const logId = Number(logIns.lastInsertRowid);

    const ownerCal = await api('GET', `/calendar?closet=${encodeURIComponent(sharedKey)}`, owner.token);
    assert.equal(ownerCal.status, 200);
    const ownerLog = (ownerCal.json.logs as CalendarLogResp[]).find((l) => l.id === logId);
    assert.ok(ownerLog);
    assert.equal(ownerLog.outfit_id, privOutfitId);
    assert.equal(ownerLog.hidden_outfit, undefined);

    const memberCal = await api(
      'GET',
      `/calendar?closet=${encodeURIComponent(sharedKey)}`,
      secondMember.token
    );
    assert.equal(memberCal.status, 200);
    const memberLog = (memberCal.json.logs as CalendarLogResp[]).find((l) => l.id === logId);
    assert.ok(memberLog);
    assert.equal(memberLog.outfit_id, null);
    assert.equal(memberLog.hidden_outfit, true);

    // Export in a shared default closet also hides the private outfit id.
    const exportHost = await createUser('cal_hid_outfit_host');
    await inviteAndAccept(exportHost, owner, exportHost.defaultCloset);
    const exportLogIns = await db
      .prepare(
        `INSERT INTO wear_logs (closet_owner, worn_date, outfit_id, item_ids, counted_wears, note, status)
         VALUES (?, '2026-12-16', ?, '[]', ?, '코디 내보내기', 'worn')`
      )
      .run(
        exportHost.defaultCloset,
        privOutfitId,
        JSON.stringify([{ o: privOutfitId, d: '2026-12-16' }])
      );
    const exportLogId = Number(exportLogIns.lastInsertRowid);
    const exportRes = await api('GET', '/account/export', exportHost.token);
    assert.equal(exportRes.status, 200);
    const exportedLog = (
      (exportRes.json.backup as { wearLogs: CalendarLogResp[] }).wearLogs || []
    ).find((l) => l.id === exportLogId);
    assert.ok(exportedLog);
    assert.equal(exportedLog.outfit_id, null);
    assert.equal(exportedLog.hidden_outfit, true);

    // PATCH without outfit_id keeps the private outfit.
    const patchNote = await api('PATCH', `/calendar/${logId}`, secondMember.token, {
      note: '메모만 바꿈',
    });
    assert.equal(patchNote.status, 200);
    assert.equal((patchNote.json.log as CalendarLogResp).outfit_id, null);
    assert.equal((patchNote.json.log as CalendarLogResp).hidden_outfit, true);
    assert.equal(
      Number((await db.prepare('SELECT outfit_id FROM wear_logs WHERE id = ?').get(logId))?.outfit_id),
      privOutfitId
    );

    // PATCH with outfit_id: null and empty item_ids keeps the private outfit.
    const patchNullOutfit = await api('PATCH', `/calendar/${logId}`, secondMember.token, {
      outfit_id: null,
      item_ids: [],
      note: '빈 코디 전송',
    });
    assert.equal(patchNullOutfit.status, 200);
    assert.equal((patchNullOutfit.json.log as CalendarLogResp).outfit_id, null);
    assert.equal((patchNullOutfit.json.log as CalendarLogResp).hidden_outfit, true);
    assert.equal(
      Number((await db.prepare('SELECT outfit_id FROM wear_logs WHERE id = ?').get(logId))?.outfit_id),
      privOutfitId
    );

    // PATCH choosing another readable outfit replaces the private outfit.
    const patchReplace = await api('PATCH', `/calendar/${logId}`, secondMember.token, {
      outfit_id: sharedOutfitId,
      item_ids: [visibleId],
    });
    assert.equal(patchReplace.status, 200);
    assert.equal((patchReplace.json.log as CalendarLogResp).outfit_id, sharedOutfitId);
    assert.equal((patchReplace.json.log as CalendarLogResp).hidden_outfit, undefined);
    assert.equal(
      Number((await db.prepare('SELECT outfit_id FROM wear_logs WHERE id = ?').get(logId))?.outfit_id),
      sharedOutfitId
    );
  });

  it('compares conditional DELETE against visible item_ids, outfit_id, and hidden_item_count', async () => {
    const sharedKey = await createSharedCloset(owner, secondMember, 'Conditional Delete Shared');
    const visibleId = await createGarment(sharedKey, '삭제 비교 셔츠', owner.token);
    const hiddenId = await createGarment(owner.defaultCloset, '삭제 비교 비공개 옷', owner.token);
    const privOutfitIns = await db
      .prepare(
        `INSERT INTO outfits (closet_owner, title, item_ids, includes_wishlist)
         VALUES (?, '삭제 비교 코디', '[]', 0)`
      )
      .run(owner.defaultCloset);
    const privOutfitId = Number(privOutfitIns.lastInsertRowid);

    const logIns = await db
      .prepare(
        `INSERT INTO wear_logs (closet_owner, worn_date, outfit_id, item_ids, weather_summary, temp_c, note, status)
         VALUES (?, '2026-12-17', ?, ?, '맑음', 10, '조건 삭제', 'worn')`
      )
      .run(sharedKey, privOutfitId, JSON.stringify([visibleId, hiddenId]));
    const logId = Number(logIns.lastInsertRowid);

    const wrongZero = await api('DELETE', `/calendar/${logId}`, secondMember.token, {
      expect: {
        worn_date: '2026-12-17',
        status: 'worn',
        item_ids: [visibleId],
        outfit_id: null,
        hidden_item_count: 0,
        note: '조건 삭제',
        weather_summary: '맑음',
        temp_c: 10,
      },
    });
    assert.equal(wrongZero.status, 409);

    const wrongTwo = await api('DELETE', `/calendar/${logId}`, secondMember.token, {
      expect: {
        worn_date: '2026-12-17',
        status: 'worn',
        item_ids: [visibleId],
        outfit_id: null,
        hidden_item_count: 2,
        note: '조건 삭제',
        weather_summary: '맑음',
        temp_c: 10,
      },
    });
    assert.equal(wrongTwo.status, 409);

    const matching = await api('DELETE', `/calendar/${logId}`, secondMember.token, {
      expect: {
        worn_date: '2026-12-17',
        status: 'worn',
        item_ids: [visibleId],
        outfit_id: null,
        hidden_item_count: 1,
        note: '조건 삭제',
        weather_summary: '맑음',
        temp_c: 10,
      },
    });
    assert.equal(matching.status, 200);
    assert.equal(await db.prepare('SELECT id FROM wear_logs WHERE id = ?').get(logId), undefined);

    const logInsNoCount = await db
      .prepare(
        `INSERT INTO wear_logs (closet_owner, worn_date, outfit_id, item_ids, weather_summary, temp_c, note, status)
         VALUES (?, '2026-12-18', ?, ?, '', NULL, '카운트 생략 삭제', 'worn')`
      )
      .run(sharedKey, privOutfitId, JSON.stringify([visibleId, hiddenId]));
    const logId2 = Number(logInsNoCount.lastInsertRowid);
    const matchingWithoutCount = await api('DELETE', `/calendar/${logId2}`, secondMember.token, {
      expect: {
        worn_date: '2026-12-18',
        status: 'worn',
        item_ids: [visibleId],
        outfit_id: null,
        note: '카운트 생략 삭제',
        weather_summary: '',
        temp_c: null,
      },
    });
    assert.equal(matchingWithoutCount.status, 200);
    assert.equal(await db.prepare('SELECT id FROM wear_logs WHERE id = ?').get(logId2), undefined);
  });

  it('detects hidden garment swaps via change_mark on conditional DELETE while keeping omitted change_mark backward compatible', async () => {
    const sharedKey = await createSharedCloset(owner, secondMember, 'Change Mark Shared');
    // A random value: it can't carry the hidden garment's number.
    const RANDOM_MARK = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    const visibleId = await createGarment(sharedKey, '표식 확인 셔츠', owner.token);
    const hiddenIdA = await createGarment(owner.defaultCloset, '비밀 옷 A', owner.token);
    const hiddenIdB = await createGarment(owner.defaultCloset, '비밀 옷 B', owner.token);

    const createRes = await api('POST', '/calendar', owner.token, {
      closet_owner: sharedKey,
      worn_date: '2026-12-19',
      item_ids: [visibleId, hiddenIdA],
      status: 'worn',
      weather_summary: '맑음',
      temp_c: 10,
      note: '변경 표식 확인',
    });
    assert.equal(createRes.status, 201);
    const logId = Number(createRes.json.id);

    const loadMemberLog = async (targetId: number): Promise<CalendarLogResp> => {
      const calRes = await api(
        'GET',
        `/calendar?closet=${encodeURIComponent(sharedKey)}`,
        secondMember.token
      );
      assert.equal(calRes.status, 200);
      const found = (calRes.json.logs as CalendarLogResp[]).find((l) => l.id === targetId);
      assert.ok(found);
      return found;
    };

    const loaded1 = await loadMemberLog(logId);
    assert.deepEqual(loaded1.item_ids, [visibleId]);
    assert.equal(loaded1.hidden_item_count, 1);
    const expect1 = {
      worn_date: '2026-12-19',
      status: 'worn',
      item_ids: loaded1.item_ids,
      outfit_id: null,
      hidden_item_count: loaded1.hidden_item_count,
      change_mark: loaded1.change_mark ?? '',
      note: '변경 표식 확인',
      weather_summary: '맑음',
      temp_c: 10,
    };

    // Owner swaps the hidden garment for another hidden one; hidden count stays 1.
    const swap1 = await api('PATCH', `/calendar/${logId}`, owner.token, {
      item_ids: [visibleId, hiddenIdB],
    });
    assert.equal(swap1.status, 200);
    const mark1 = String((swap1.json.log as CalendarLogResp).change_mark ?? '');
    assert.ok(mark1.length > 0);
    assert.notEqual(mark1, expect1.change_mark);
    assert.match(mark1, RANDOM_MARK);

    // (a) Stale expect with change_mark returns 409 LOG_CHANGED and keeps the row.
    const staleDel = await api('DELETE', `/calendar/${logId}`, secondMember.token, {
      expect: expect1,
    });
    assert.equal(staleDel.status, 409);
    assert.equal(staleDel.json.error, 'LOG_CHANGED');
    assert.ok(await db.prepare('SELECT id FROM wear_logs WHERE id = ?').get(logId));

    // Invalid types for change_mark are rejected as not matching.
    for (const badMark of [[], {}, true, false]) {
      const badDel = await api('DELETE', `/calendar/${logId}`, secondMember.token, {
        expect: { ...expect1, change_mark: badMark },
      });
      assert.equal(badDel.status, 409);
      assert.equal(badDel.json.error, 'LOG_CHANGED');
    }

    // After reloading, DELETE with the updated change_mark succeeds.
    const loaded2 = await loadMemberLog(logId);
    assert.deepEqual(loaded2.item_ids, [visibleId]);
    assert.equal(loaded2.hidden_item_count, 1);
    assert.equal(loaded2.change_mark, mark1);
    const freshDel = await api('DELETE', `/calendar/${logId}`, secondMember.token, {
      expect: {
        ...expect1,
        hidden_item_count: loaded2.hidden_item_count,
        change_mark: loaded2.change_mark,
      },
    });
    assert.equal(freshDel.status, 200);
    assert.equal(await db.prepare('SELECT id FROM wear_logs WHERE id = ?').get(logId), undefined);

    // (b) Omitting change_mark preserves the previous behavior when hidden count is unchanged.
    const createRes2 = await api('POST', '/calendar', owner.token, {
      closet_owner: sharedKey,
      worn_date: '2026-12-20',
      item_ids: [visibleId, hiddenIdA],
      status: 'worn',
      weather_summary: '',
      temp_c: null,
      note: '표식 생략 확인',
    });
    assert.equal(createRes2.status, 201);
    const logId2 = Number(createRes2.json.id);

    const loadedOld = await loadMemberLog(logId2);
    const expectNoMark = {
      worn_date: '2026-12-20',
      status: 'worn',
      item_ids: loadedOld.item_ids,
      outfit_id: null,
      hidden_item_count: loadedOld.hidden_item_count,
      note: '표식 생략 확인',
      weather_summary: '',
      temp_c: null,
    };

    const swap2 = await api('PATCH', `/calendar/${logId2}`, owner.token, {
      item_ids: [visibleId, hiddenIdB],
    });
    assert.equal(swap2.status, 200);
    const mark2 = String((swap2.json.log as CalendarLogResp).change_mark ?? '');
    assert.ok(mark2.length > 0);
    assert.match(mark2, RANDOM_MARK);

    // (c) A second edit produces a different change_mark that still hides garment ids.
    const swap3 = await api('PATCH', `/calendar/${logId2}`, owner.token, {
      item_ids: [visibleId, hiddenIdA],
    });
    assert.equal(swap3.status, 200);
    const mark3 = String((swap3.json.log as CalendarLogResp).change_mark ?? '');
    assert.ok(mark3.length > 0);
    assert.notEqual(mark3, mark2);
    assert.match(mark3, RANDOM_MARK);

    const delWithoutMark = await api('DELETE', `/calendar/${logId2}`, secondMember.token, {
      expect: expectNoMark,
    });
    assert.equal(delWithoutMark.status, 200);
    assert.equal(await db.prepare('SELECT id FROM wear_logs WHERE id = ?').get(logId2), undefined);
  });
});

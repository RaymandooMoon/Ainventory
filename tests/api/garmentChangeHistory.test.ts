// Change history of a garment: written with the edit, off by default, seen by the owner only.
import assert from 'node:assert/strict';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import { reconcileCalendarMutationStatsInTx } from '../../server/calendarStatsService.js';
import {
  ensureGarmentChangeTable,
  forgetEarlierOwnersValues,
  GARMENT_CHANGE_RECORD_FROM,
  recordGarmentChanges,
  setGarmentChangeRecordFromForTests,
} from '../../server/garmentChangeHistoryService.js';
import { getSeoulTodayIso } from '../../src/shared/garmentLifePolicy.js';
import { type CoreApiContext, type TestUser, LIVE_FRAME_A, baseGarment, startCoreApiServer } from '../helpers/coreApi.ts';

describe('garment change history', () => {
  let ctx: CoreApiContext;
  let ann: TestUser;
  let ben: TestUser;
  let id = 0;
  const today = getSeoulTodayIso();
  const image_data = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

  const db = () => ctx.db as any;
  const call = (method: string, path: string, user: TestUser, body?: unknown) =>
    ctx.request(method as any, `/api${path}`, { token: user.token, body } as any);
  async function add(user: TestUser, closet: string, fields: Record<string, unknown> = {}) {
    const res = await call('POST', '/garments', user, baseGarment(closet, { name: '코트', brand: 'A', price: 1000, ...fields }));
    assert.equal(res.status, 201);
    return Number(res.body.garment.id);
  }
  async function joinCloset(owner: TestUser, closetKey: string, member: TestUser) {
    const invite = await call('POST', '/closets/invitations', owner, { closetKey, mode: 'invite', channel: 'link' });
    assert.equal(invite.status, 201);
    const token = decodeURIComponent(String(invite.body.invitePath).split('/').pop() || '');
    assert.equal((await call('POST', `/closets/invitations/${token}/accept`, member, {})).status, 200);
  }
  const edit = async (user: TestUser, garment: number, body: unknown) => {
    const res = await call('PATCH', `/garments/${garment}`, user, body);
    assert.equal(res.status, 200);
    return res;
  };
  const lines = async (garment = id) =>
    (await db().prepare('SELECT field, old_value, new_value, changed_day FROM garment_changes WHERE garment_id = ? ORDER BY id').all(garment))
      .map((r: any) => [r.field, r.old_value, r.new_value, r.changed_day]);

  before(async () => {
    ctx = await startCoreApiServer();
    ann = await ctx.registerUser('change-ann@example.com', 'ChangeAnn');
    ben = await ctx.registerUser('change-ben@example.com', 'ChangeBen');
    await ensureGarmentChangeTable(ctx.db);
  });
  beforeEach(async () => {
    id = await add(ann, ann.defaultCloset);
    setGarmentChangeRecordFromForTests(today);
  });
  afterEach(() => setGarmentChangeRecordFromForTests(null));
  after(() => ctx.close());

  it('is off until a start day is set, and before that day', async () => {
    assert.equal(GARMENT_CHANGE_RECORD_FROM, null);
    for (const day of [null, '2999-01-01']) {
      setGarmentChangeRecordFromForTests(day);
      await edit(ann, id, { price: day ? 5 : 7 });
    }
    assert.deepEqual(await lines(), []);
  });

  it('keeps the changed fields only, one line per field and day, without time or person', async () => {
    await edit(ann, id, { brand: 'B', price: 1000, name: '다른 이름', notes: '메모', is_favorite: true });
    await edit(ann, id, { brand: ' B ', size: 'M', purchase_date: '2026-01-02', wear_count: 3 });
    await edit(ann, id, { brand: 'C' });
    assert.deepEqual(await lines(), [
      ['brand', 'A', 'C', today],
      ['size', null, 'M', today],
      ['purchase_date', null, '2026-01-02', today],
      ['wear_count', '0', '3', today],
    ]);
    await edit(ann, id, { brand: 'A' });
    assert.equal((await lines()).some(([field]: any) => field === 'brand'), false, 'set back on the same day');
    const row = await db().prepare('SELECT * FROM garment_changes LIMIT 1').get();
    assert.deepEqual(Object.keys(row).sort(), ['changed_day', 'field', 'garment_id', 'id', 'new_value', 'old_value']);
  });

  it('ignores identical current bytes at a new address even without a certificate', async () => {
    const uploaded = await ctx.media.saveDataUrlImage(image_data, ann.defaultCloset);
    assert.ok(uploaded.url);
    await db().prepare('UPDATE garments SET image_url = ? WHERE id = ?').run(uploaded.url, id);
    await edit(ann, id, { image_data });
    assert.deepEqual(await lines(), []);
  });

  it('notes a return to the certified photo when the current photo differs', async () => {
    const photo = await ctx.media.saveDataUrlImage(image_data, ann.defaultCloset, '', { includeSha256: true });
    assert.ok(photo.url && 'sha256' in photo && photo.sha256);
    await db().prepare(`UPDATE garments SET authenticity_status = 'authentic', authenticity_certified_json = ?,
      image_url = '/seed/navy-shirt.jpg', original_front_url = NULL WHERE id = ?`)
      .run(JSON.stringify({ image_url: photo.url, image_sha256: photo.sha256, brand: 'A', price: 1000 }), id);
    const restored = await edit(ann, id, { image_data });
    assert.equal(restored.body.garment.authenticity_edited, false);
    assert.deepEqual(await lines(), [['photo', null, null, today]]);
  });

  it('notes that the photo changed, not which picture it was', async () => {
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    await edit(ann, id, { image_data: png });
    assert.deepEqual(await lines(), [['photo', null, null, today]]);
  });

  it('leaves no line when the edit itself is undone', async () => {
    await assert.rejects(db().transaction(async (tx: any) => {
      await recordGarmentChanges(tx, id, [{ field: 'price', from: '1', to: '2' }]);
      throw new Error('undo');
    }));
    assert.deepEqual(await lines(), []);
  });

  it('notes a worn day that is moved or deleted, but no plan', async () => {
    const log = async (worn_date: string, status: string) => {
      const res = await call('POST', '/calendar', ann, { closet_owner: ann.defaultCloset, worn_date, item_ids: [id], status });
      assert.equal(res.status, 201);
      return Number(res.body.log?.id ?? res.body.id);
    };
    const worn = await log('2026-12-20', 'worn');
    assert.equal((await call('PATCH', `/calendar/${worn}`, ann, { worn_date: '2026-12-21' })).status, 200);
    assert.equal((await call('PATCH', `/calendar/${worn}`, ann, { note: '메모' })).status, 200);
    assert.equal((await call('DELETE', `/calendar/${worn}`, ann)).status, 200);
    const plan = await log('2026-12-22', 'planned');
    assert.equal((await call('DELETE', `/calendar/${plan}`, ann)).status, 200);
    assert.deepEqual(await lines(), [
      ['wear_record', '2026-12-20', '2026-12-21', today],
      ['wear_record', '2026-12-21', null, today],
    ]);
  });

  it('notes a deleted wash', async () => {
    const res = await call('POST', `/garments/${id}/life`, ann, { kind: 'wash', eventDate: '2026-12-20', method: 'hand' });
    assert.equal(res.status, 201);
    assert.equal((await call('DELETE', `/garments/${id}/life/${res.body.event.id}`, ann)).status, 200);
    assert.deepEqual(await lines(), [['care_record', 'wash 2026-12-20', null, today]]);
  });

  it('keeps nothing about a wish list item', async () => {
    const wish = await add(ann, ann.wishlistClosetKey);
    await edit(ann, wish, { price: 9 });
    assert.deepEqual(await lines(wish), []);
  });

  it('goes with the garment', async () => {
    await edit(ann, id, { price: 9 });
    assert.equal((await lines()).length, 1);
    assert.equal((await call('DELETE', `/garments/${id}`, ann)).status, 200);
    assert.deepEqual(await lines(), []);
  });

  it('is in the owner\'s download only, and a garment answer never carries it', async () => {
    const answer = await edit(ann, id, { price: 9 });
    assert.equal(/garment_changes|old_value|garmentChanges/.test(JSON.stringify(answer.body)), false);
    const mine = (await call('GET', '/account/export', ann)).body.backup.garmentChanges;
    assert.deepEqual(mine.filter((c: any) => c.garmentId === id), [
      { garmentId: id, field: 'price', before: '1000', after: '9', day: today },
    ]);
    assert.deepEqual((await call('GET', '/account/export', ben)).body.backup.garmentChanges, []);
  });

  it('keeps a cleared line separate from same-day edits, including an initially empty field', async () => {
    await edit(ann, id, { brand: 'B' });
    await forgetEarlierOwnersValues(ctx.db, ann.defaultCloset, ben.id);
    await db().prepare('UPDATE garments SET owner_user_id = ?, closet_owner = ? WHERE id = ?')
      .run(ben.id, ben.defaultCloset, id);
    await edit(ben, id, { brand: 'C', size: 'S' });
    await edit(ben, id, { brand: '', size: 'M' });
    assert.deepEqual(await lines(), [
      ['brand', null, null, today],
      ['brand', 'B', null, today],
      ['size', null, 'M', today],
    ]);
    await edit(ben, id, { brand: 'B', size: '' });
    assert.deepEqual(await lines(), [['brand', null, null, today]]);
  });

  it('checks the current owner when reading history during a download', async (t) => {
    const prepare = db().prepare.bind(db());
    let transferred = false;
    t.mock.method(db(), 'prepare', (sql: string) => {
      const stmt = prepare(sql);
      if (!/FROM garment_changes/i.test(sql)) return stmt;
      return { ...stmt, async all(...args: unknown[]) {
        await prepare('UPDATE garments SET closet_owner = ?, owner_user_id = ? WHERE id = ?')
          .run(ben.defaultCloset, ben.id, id);
        await edit(ben, id, { price: 47 });
        transferred = true;
        return stmt.all(...args);
      } };
    });
    const download = await call('GET', '/account/export', ann);
    assert.equal(transferred, true);
    assert.equal(download.body.backup.garmentChanges.some((c: any) => c.garmentId === id), false);
  });

  it('exports ownerless history only while the default closet belongs to one member', async () => {
    await edit(ann, id, { price: 12 });
    await db().prepare('UPDATE garments SET owner_user_id = NULL WHERE id = ?').run(id);
    const included = async () => (await call('GET', '/account/export', ann)).body.backup.garmentChanges
      .some((c: any) => c.garmentId === id);
    assert.equal(await included(), true);
    await db().prepare('UPDATE users SET default_closet = ? WHERE id = ?').run(ann.defaultCloset, ben.id);
    try {
      assert.equal(await included(), false);
    } finally {
      await db().prepare('UPDATE users SET default_closet = ? WHERE id = ?').run(ben.defaultCloset, ben.id);
    }
  });

  it('locks garments before clearing history or reconciling a removed wear on PostgreSQL', async () => {
    const queries: string[] = [];
    const conn = { dialect: 'postgres', prepare(sql: string) {
      queries.push(sql);
      return { all: async () => [], run: async () => ({ changes: 1 }) };
    } };
    await forgetEarlierOwnersValues(conn, ann.defaultCloset, ben.id);
    assert.match(queries[0], /FROM garments .*ORDER BY id FOR UPDATE/s);
    assert.match(queries[1], /UPDATE garment_changes/);
    const firstRead = async (status: string) => {
      queries.length = 0;
      await reconcileCalendarMutationStatsInTx(conn, { prevLog: { status, worn_date: today, item_ids: [id] } });
      return queries[0];
    };
    assert.match(await firstRead('worn'), /FROM garments .*ORDER BY id FOR UPDATE/s);
    assert.doesNotMatch(await firstRead('planned'), /FOR UPDATE/);
    setGarmentChangeRecordFromForTests(null);
    assert.doesNotMatch(await firstRead('worn'), /FOR UPDATE/, 'nothing changes while recording is off');
  });

  it('keeps the new owner’s same-day photo and price edits when the former account is deleted', async () => {
    const member = await ctx.registerUser('change-former@example.com', 'Former');
    const shared = (await call('POST', '/closets', member, { name: 'Coats' })).body.closet.closetKey;
    await joinCloset(member, shared, ben);
    const coat = await add(member, shared, { ownership_scope: 'shared' });
    await edit(member, coat, { price: 8, image_data });
    for (const user of [member, ben]) {
      assert.equal((await call('POST', `/closets/${shared}/leave`, user, { reclaimOwnedItems: false })).status, 200);
    }
    assert.deepEqual(await lines(coat), [['price', null, null, today], ['photo', null, null, today]]);
    await edit(ben, coat, { price: 13, image_data: LIVE_FRAME_A });
    const deleted = await call('DELETE', '/auth/account', member, { confirmPermanentDelete: true, expectedMemberId: member.id });
    assert.equal(deleted.status, 200);
    assert.deepEqual(await lines(coat), [['price', '8', '13', today], ['photo', null, null, today]]);
  });

  it('erases the departing owner’s history, keeps the remaining owner’s and skips ambiguous edits', async () => {
    const member = await ctx.registerUser('change-shared@example.com', 'Shared');
    await joinCloset(ann, ann.defaultCloset, member);
    const coat = await add(member, ann.defaultCloset);
    const legacy = await add(ann, ann.defaultCloset);
    await edit(ann, id, { price: 15 });
    await db().prepare('UPDATE garments SET owner_user_id = NULL WHERE id = ?').run(legacy);
    await edit(ann, legacy, { price: 18 });
    await edit(member, coat, { price: 9 });
    const deleted = await call('DELETE', '/auth/account', member, { confirmPermanentDelete: true, expectedMemberId: member.id });
    assert.equal(deleted.status, 200);
    assert.ok(await db().prepare('SELECT id FROM garments WHERE id = ?').get(coat));
    assert.deepEqual(await lines(coat), []);
    assert.deepEqual(await lines(), [['price', '1000', '15', today]]);
    assert.deepEqual(await lines(legacy), []);
  });

  it('never exposes a shared ownerless edit in the remaining member’s download after account deletion', async () => {
    const member = await ctx.registerUser('change-editor@example.com', 'Editor');
    await joinCloset(ann, ann.defaultCloset, member);
    const imported = await call('POST', '/garments/import-samples', ann, {
      closet_owner: ann.defaultCloset, sample_keys: ['s4_spring_01_beige_trench'],
    });
    assert.equal(imported.status, 201);
    const coat = imported.body.garments[0];
    assert.equal(coat.owner_user_id, null);
    assert.notEqual(coat.price, 18);
    await edit(member, coat.id, { price: 18 });
    const recorded = await lines(coat.id);
    const deleted = await call('DELETE', '/auth/account', member, { confirmPermanentDelete: true, expectedMemberId: member.id });
    assert.equal(deleted.status, 200);
    const download = await call('GET', '/account/export', ann);
    assert.equal(download.status, 200);
    const { garments, garmentChanges } = download.body.backup;
    assert.equal(garments.find((g: { id: number }) => g.id === coat.id)?.price, 18);
    assert.deepEqual(garmentChanges.filter((c: { garmentId: number }) => c.garmentId === coat.id), []);
    assert.deepEqual(recorded, []);
  });

  it('records ordinary personal garments but skips legacy garments with no owner even when alone', async () => {
    const owner = await ctx.db.prepare('SELECT owner_user_id FROM garments WHERE id = ?').get(id);
    assert.equal(owner?.owner_user_id, ann.id);
    await edit(ann, id, { price: 12 });
    assert.deepEqual(await lines(), [['price', '1000', '12', today]]);
    const legacy = await add(ann, ann.defaultCloset);
    await ctx.db.prepare('UPDATE garments SET owner_user_id = NULL WHERE id = ?').run(legacy);
    await edit(ann, legacy, { price: 18 });
    assert.deepEqual(await lines(legacy), []);
  });

  it('erases only the deleted owner’s history in surviving closets, even after leaving and switching recording off', async () => {
    const member = await ctx.registerUser('change-deleting@example.com', 'Deleting');
    await joinCloset(ann, ann.defaultCloset, member);
    const coat = await add(member, ann.defaultCloset);
    await edit(member, coat, { price: 9, brand: 'B' });
    await edit(ann, id, { price: 12 });
    const elsewhere = await add(member, member.defaultCloset);
    await edit(member, elsewhere, { price: 7 });
    await db().prepare('UPDATE garments SET closet_owner = ? WHERE id = ?').run(ben.defaultCloset, elsewhere);
    assert.equal((await call('POST', `/closets/${ann.defaultCloset}/leave`, member, { reclaimOwnedItems: false })).status, 200);
    assert.equal((await lines(coat)).length, 2);
    setGarmentChangeRecordFromForTests(null);
    const deleted = await call('DELETE', '/auth/account', member, { confirmPermanentDelete: true, expectedMemberId: member.id });
    assert.equal(deleted.status, 200);
    assert.equal((await db().prepare('SELECT id FROM garments WHERE id IN (?, ?)').all(coat, elsewhere)).length, 2);
    assert.deepEqual(await lines(coat), []);
    assert.deepEqual(await lines(elsewhere), []);
    assert.deepEqual(await lines(), [['price', '1000', '12', today]]);
  });

  it('erases legacy history in a surviving sole default closet and rolls back on failed deletion', async () => {
    const member = await ctx.registerUser('change-legacy@example.com', 'Legacy');
    const coat = await add(member, member.defaultCloset);
    await edit(member, coat, { price: 8 });
    await db().prepare('UPDATE garments SET owner_user_id = NULL WHERE id = ?').run(coat);
    // A different creator prevents the closet itself from being purged.
    await db().prepare('UPDATE closets SET created_by_user_id = ? WHERE closet_key = ?').run(ann.id, member.defaultCloset);
    const remove = () => call('DELETE', '/auth/account', member, { confirmPermanentDelete: true, expectedMemberId: member.id });
    await db().exec("CREATE TRIGGER stop_delete BEFORE DELETE ON users BEGIN SELECT RAISE(ABORT, 'rollback'); END");
    try {
      assert.equal((await remove()).status, 500);
      assert.deepEqual(await lines(coat), [['price', '1000', '8', today]]);
    } finally {
      await db().exec('DROP TRIGGER stop_delete');
    }
    assert.equal((await remove()).status, 200);
    assert.ok(await db().prepare('SELECT id FROM garments WHERE id = ?').get(coat));
    assert.deepEqual(await lines(coat), []);
  });

  it('hides the values from others in a shared closet and drops them for a new owner', async () => {
    await joinCloset(ann, ann.defaultCloset, ben);
    const { closet_owner: shared } = await db().prepare('SELECT closet_owner FROM garments WHERE id = ?').get(id);
    const coat = await add(ben, shared);
    await edit(ben, coat, { price: 9 });
    assert.deepEqual(await lines(coat), [['price', '1000', '9', today]]);
    const anns = (await call('GET', '/account/export', ann)).body.backup.garmentChanges;
    assert.equal(anns.some((c: any) => c.garmentId === coat), false, 'others in the shared closet do not get them');
    assert.equal((await call('POST', `/closets/${shared}/leave`, ben, { reclaimOwnedItems: false })).status, 200);
    await forgetEarlierOwnersValues(ctx.db, shared, ben.id);
    assert.deepEqual(await lines(coat), [['price', '1000', '9', today]], 'the owner keeps their own');
    await forgetEarlierOwnersValues(ctx.db, shared, ann.id);
    assert.deepEqual(await lines(coat), [['price', null, null, today]]);
  });
});

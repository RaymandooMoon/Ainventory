// Change history of a garment: written with the edit, off by default, seen by the owner only.
import assert from 'node:assert/strict';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import {
  ensureGarmentChangeTable,
  forgetEarlierOwnersValues,
  GARMENT_CHANGE_RECORD_FROM,
  recordGarmentChanges,
  setGarmentChangeRecordFromForTests,
} from '../../server/garmentChangeHistoryService.js';
import { getSeoulTodayIso } from '../../src/shared/garmentLifePolicy.js';
import { type CoreApiContext, type TestUser, baseGarment, startCoreApiServer } from '../helpers/coreApi.ts';

describe('garment change history', () => {
  let ctx: CoreApiContext;
  let ann: TestUser;
  let ben: TestUser;
  let id = 0;
  const today = getSeoulTodayIso();

  const db = () => ctx.db as any;
  const call = (method: string, path: string, user: TestUser, body?: unknown) =>
    ctx.request(method as any, `/api${path}`, { token: user.token, body } as any);
  async function add(user: TestUser, closet: string, fields: Record<string, unknown> = {}) {
    const res = await call('POST', '/garments', user, baseGarment(closet, { name: '코트', brand: 'A', price: 1000, ...fields }));
    assert.equal(res.status, 201);
    return Number(res.body.garment.id);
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

  it('hides the values from others in a shared closet and drops them for a new owner', async () => {
    const invite = await call('POST', '/closets/invitations', ann, { closetKey: ann.defaultCloset, mode: 'invite', channel: 'link' });
    assert.equal(invite.status, 201);
    const token = decodeURIComponent(String(invite.body.invitePath).split('/').pop() || '');
    assert.equal((await call('POST', `/closets/invitations/${token}/accept`, ben, {})).status, 200);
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

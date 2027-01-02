import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startCoreApiServer } from '../helpers/coreApi.ts';
import { createMemberReturnRecorder, getMemberReturnWeeks } from '../../server/memberReturnService.js';

test('only an explicit app open reaches the recorder, even across Korean midnight', async (t) => {
  const calls: number[] = [];
  let now = Date.parse('2027-01-07T14:59:59Z');
  const ctx = await startCoreApiServer({ apiRouterOptions: {
    noteMemberReturn(id: number) {
      calls.push(id);
      return record(id);
    },
  } });
  t.after(() => ctx.close());
  const record = createMemberReturnRecorder(ctx.db, { recordFrom: '2027-01-01', now: () => now });
  const member = await ctx.registerUser('returns@example.com', 'Returns');
  await ctx.db.prepare('UPDATE users SET created_at = ? WHERE id = ?').run('2027-01-01', member.id);
  const get = (path: string, accept = 'application/json') =>
    ctx.request('GET', '/api' + path, { token: member.token, headers: { Accept: accept } });
  const sign = 'application/json;app-open=1';
  assert.equal((await get('/auth/me', sign)).status, 200);
  assert.deepEqual(calls, [member.id]);
  now += 2000;
  for (const path of ['/closets', '/auth/me', '/auth/me', '/closets']) {
    assert.equal((await get(path)).status, 200);
  }
  await get('/auth/me', 'application/json;app-open=0');
  await get('/closets', sign);
  await ctx.request('GET', '/api/auth/me', { headers: { Accept: sign, 'X-Demo-Mode': 'sample' } });
  assert.deepEqual(calls, [member.id]);
  assert.deepEqual(await getMemberReturnWeeks(ctx.db, member.id), []);
  assert.equal((await get('/auth/me', sign)).status, 200);
  await get('/closets');
  assert.deepEqual(calls, [member.id, member.id]);
  assert.deepEqual(await getMemberReturnWeeks(ctx.db, member.id), [1]);
});

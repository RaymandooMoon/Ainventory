import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createPostgresAdapterFromPool } from '../../server/dbAdapter.js';
import { ensureAiQuotaTable, reserveAiQuotaSlot } from '../../server/aiQuotaService.js';

it('seeds inside the same PostgreSQL member lock as regular vision usage', async () => {
  const queries: { sql: string; params: unknown[] }[] = [];
  const client = {
    async query(sql: string, params: unknown[] = []) {
      queries.push({ sql: sql.trim(), params });
      if (/SELECT id FROM users/.test(sql)) return { rows: [{ id: 123 }] };
      if (/SELECT a.used/.test(sql)) {
        return { rows: [{ used: null, garments: 3, analyses: 4, held: 0 }] };
      }
      if (/INSERT INTO ai_usage_logs/.test(sql)) return { rows: [{ id: 8 }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    },
    release() {},
  };
  const { db } = createPostgresAdapterFromPool({ ...client, async connect() { return client; } });
  await ensureAiQuotaTable(db);
  const slot = await reserveAiQuotaSlot(db, {
    userId: 123, subscriptionTier: 'free', feature: 'garment_vision', purpose: 'register',
  });
  assert.equal(slot.usesStartAllowance, true);
  assert.equal(slot.usageLogId, 8);
  const tx = queries.slice(queries.findIndex(q => q.sql === 'BEGIN'));
  assert.match(tx[1].sql, /pg_advisory_xact_lock/);
  assert.deepEqual(tx[1].params, ['ai_quota|123|garment_vision']);
  assert.match(tx[2].sql, /FOR KEY SHARE/);
  const seed = tx.find(q => q.sql.startsWith('INSERT INTO vision_start_allowances'));
  assert.ok(seed);
  assert.doesNotMatch(seed.sql, /RETURNING id|\?/);
  assert.deepEqual(seed.params.slice(0, 2), [123, 4]);
  assert.match(tx.at(-2)!.sql, /INSERT INTO ai_usage_logs/);
  assert.equal(tx.at(-2)!.params.at(-1), 'start');
  assert.equal(tx.at(-1)!.sql, 'COMMIT');
});

// Unit TDD regression tests for Wave 2 security hardening (M-01, H-06, M-08, L-03, L-05, M-14 PG savepoint)
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { afterEach, describe, it } from 'node:test';
import { resolveProfileConfigKey } from '../../server/db.js';
import { getPermissionsForRole, getUserPermissionOverrides } from '../../server/rbac.js';
import { consumeDistributedRateLimit } from '../../server/rateLimitStore.js';
import {
  checkDistributedRateLimit,
  createApiRouter,
  resetAppleJwksCacheForTest,
  verifyAppleIdentityToken,
} from '../../server/api.js';
import { createPostgresAdapterFromPool } from '../../server/dbAdapter.js';

function createSignedAppleJwt(privateKey: crypto.KeyObject, kid: string, aud: string) {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      iss: 'https://appleid.apple.com',
      aud,
      sub: 'apple_concurrent_sub_001',
      email: 'concurrent@example.com',
      email_verified: true,
      exp: Math.floor(Date.now() / 1000) + 300,
    })
  ).toString('base64url');
  const sig = crypto
    .sign('RSA-SHA256', Buffer.from(`${header}.${payload}`, 'utf8'), privateKey)
    .toString('base64url');
  return `${header}.${payload}.${sig}`;
}

describe('Unit: Wave 2 Security Hardening (M-01, H-06, M-08, L-03, L-05, M-14)', () => {
  afterEach(() => {
    resetAppleJwksCacheForTest();
  });

  it('prevents guest profileKey from colliding with user:N namespace (M-01)', () => {
    assert.equal(resolveProfileConfigKey({ userId: 42 }), 'user:42');
    assert.equal(resolveProfileConfigKey({ profileKey: 'user:42' }), 'guest:user:42');
    assert.equal(resolveProfileConfigKey({ profileKey: 'USER:99' }), 'guest:USER:99');
    assert.equal(resolveProfileConfigKey({ profileKey: 'us er:5' }), 'guest:user:5');
    assert.equal(resolveProfileConfigKey({ profileKey: 'client_abc-123' }), 'client_abc-123');
  });

  it('fails closed on RBAC DB lookup errors and preserves legitimate 0-row roles (H-06)', async () => {
    const failingDb = {
      prepare: () => ({
        all: async () => {
          throw new Error('connection refused');
        },
      }),
    };

    await assert.rejects(() => getPermissionsForRole(failingDb, 'member'), /connection refused/);
    await assert.rejects(() => getUserPermissionOverrides(failingDb, 7), /connection refused/);

    const emptyRoleDb = {
      prepare: () => ({
        all: async () => [],
      }),
    };
    const emptyPerms = await getPermissionsForRole(emptyRoleDb, 'member');
    assert.deepEqual(emptyPerms, []);

    const missingTableDb = {
      prepare: () => ({
        all: async () => {
          throw new Error('SQLITE_ERROR: no such table: user_permission_overrides');
        },
      }),
    };
    assert.deepEqual(await getUserPermissionOverrides(missingTableDb, 7), {});
  });

  it('deduplicates concurrent Apple JWKS fetches via in-flight promise sharing (L-03)', async () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'apple-race-kid-1', use: 'sig', alg: 'RS256' };
    const token = createSignedAppleJwt(privateKey, 'apple-race-kid-1', 'com.ainventory.test');

    let fetchCount = 0;
    const delayedFetch = async () => {
      fetchCount += 1;
      await new Promise((r) => setTimeout(r, 35));
      return new Response(JSON.stringify({ keys: [jwk] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        verifyAppleIdentityToken(token, 'com.ainventory.test', {
          fetchImpl: delayedFetch,
          ignoreEnvPem: true,
        })
      )
    );
    assert.equal(results.length, 5);
    assert.equal(fetchCount, 1, `Expected 1 deduplicated JWKS fetch, got ${fetchCount}`);

    // After a failed fetch, the next call must retry cleanly instead of caching rejection
    resetAppleJwksCacheForTest();
    let attempt = 0;
    const failOnceFetch = async () => {
      attempt += 1;
      if (attempt === 1) {
        return new Response('upstream error', { status: 503 });
      }
      return new Response(JSON.stringify({ keys: [jwk] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };
    await assert.rejects(() =>
      verifyAppleIdentityToken(token, 'com.ainventory.test', {
        fetchImpl: failOnceFetch,
        ignoreEnvPem: true,
      })
    );
    const recovered = await verifyAppleIdentityToken(token, 'com.ainventory.test', {
      fetchImpl: failOnceFetch,
      ignoreEnvPem: true,
    });
    assert.equal(recovered.sub, 'apple_concurrent_sub_001');
    assert.equal(attempt, 2);
  });

  it('strips query strings from error logs and delegates when headersSent is true (L-05)', () => {
    const router = createApiRouter();
    const errLayer = (router as unknown as { stack: Array<{ handle: (...args: unknown[]) => unknown }> }).stack.find(
      (layer) => typeof layer.handle === 'function' && layer.handle.length === 4
    );
    assert.ok(errLayer, 'Expected Express 4-arity global error handler');

    const capturedLogs: string[] = [];
    const origError = console.error;
    console.error = (...args: unknown[]) => {
      capturedLogs.push(args.map(String).join(' '));
    };

    try {
      let statusCode = 0;
      const fakeRes = {
        headersSent: false,
        status(code: number) {
          statusCode = code;
          return this;
        },
        json() {
          return this;
        },
      };
      errLayer.handle(
        new Error('boom'),
        { method: 'GET', originalUrl: '/api/auth/google/callback?code=TOP_SECRET_AUTH_CODE&state=xyz' },
        fakeRes,
        () => {}
      );
      assert.equal(statusCode, 500);
      assert.ok(capturedLogs.length >= 1);
      assert.equal(
        capturedLogs.some((line) => line.includes('TOP_SECRET_AUTH_CODE')),
        false,
        `Error log leaked query string: ${capturedLogs.join('\n')}`
      );

      let nextCalledWith: unknown = null;
      let statusCalledWhenSent = false;
      const sentErr = new Error('after-headers-sent');
      errLayer.handle(
        sentErr,
        { method: 'GET', originalUrl: '/api/stream?token=abc' },
        {
          headersSent: true,
          status() {
            statusCalledWhenSent = true;
            return this;
          },
          json() {
            return this;
          },
        },
        (e: unknown) => {
          nextCalledWith = e;
        }
      );
      assert.equal(statusCalledWhenSent, false);
      assert.equal(nextCalledWith, sentErr);
    } finally {
      console.error = origError;
    }
  });

  it('atomically increments distributed rate limit counter via single UPSERT without lost increments (M-08)', async () => {
    // Non-transactional simulated DB: proves consumeDistributedRateLimit uses a single atomic UPSERT
    // rather than read-modify-write SELECT + UPDATE (which loses increments under concurrent calls).
    const rows = new Map<string, { window_start_ms: number; count: number; expires_at_ms: number }>();
    const mockAtomicDb = {
      exec: async () => {},
      prepare(sql: string) {
        return {
          run: async (...params: unknown[]) => {
            if (/ON CONFLICT/i.test(sql)) {
              const key = String(params[0]);
              const winStart = Number(params[1]);
              const expiresAt = Number(params[2]);
              const maxParam = Number(params[3] ?? 999);
              const prev = rows.get(key);
              if (!prev || prev.expires_at_ms <= winStart) {
                rows.set(key, { window_start_ms: winStart, count: 1, expires_at_ms: expiresAt });
              } else if (prev.count <= maxParam) {
                prev.count += 1;
              }
              return { changes: 1, lastInsertRowid: 0 };
            }
            // Simulate async interleaving on legacy non-atomic UPDATE
            await new Promise((r) => setTimeout(r, 15));
            const nextCount = Number(params[0]);
            const key = String(params[1]);
            const prev = rows.get(key);
            if (prev) prev.count = nextCount;
            return { changes: 1, lastInsertRowid: 0 };
          },
          get: async (key: string) => {
            await new Promise((r) => setTimeout(r, 10));
            const row = rows.get(String(key));
            return row ? { ...row } : undefined;
          },
        };
      },
    };

    const nowMs = 1_700_000_000_000;
    const outcomes = await Promise.all(
      Array.from({ length: 5 }, () =>
        consumeDistributedRateLimit(mockAtomicDb, 'race_bucket', {
          maxCount: 2,
          windowMs: 60_000,
          nowMs,
        })
      )
    );
    const allowedCount = outcomes.filter((r) => r.allowed).length;
    assert.ok(
      allowedCount <= 2,
      `Expected <= 2 allowed under atomic UPSERT, got ${allowedCount} (${JSON.stringify(outcomes)})`
    );
  });

  it('recovers PostgreSQL transactions via nested SAVEPOINT on 42P01 missing table while rethrowing 42703 column errors (M-14)', async () => {
    const { deleteOptionalUserTableRow } = await import('../../server/routes/authAccountProfileRoutes.js');
    let aborted = false;
    const queries: string[] = [];
    const mockClient = {
      async query(sql: string) {
        queries.push(sql);
        if (/^ROLLBACK TO SAVEPOINT/i.test(sql)) {
          aborted = false;
          return { rows: [], rowCount: 0 };
        }
        if (/^BEGIN|^COMMIT|^ROLLBACK|^SAVEPOINT|^RELEASE SAVEPOINT/i.test(sql)) {
          if (/^ROLLBACK$/i.test(sql)) aborted = false;
          return { rows: [], rowCount: 0 };
        }
        if (aborted) {
          const err = new Error('current transaction is aborted') as Error & { code?: string };
          err.code = '25P02';
          throw err;
        }
        if (/missing_optional_table/i.test(sql)) {
          aborted = true;
          const err = new Error('relation "missing_optional_table" does not exist') as Error & { code?: string };
          err.code = '42P01';
          throw err;
        }
        if (/bad_column_table/i.test(sql)) {
          aborted = true;
          const err = new Error('column "bogus" does not exist') as Error & { code?: string };
          err.code = '42703';
          throw err;
        }
        return { rows: [], rowCount: 1 };
      },
      release() {},
    };
    const { db: pgAdapter } = createPostgresAdapterFromPool({
      connect: async () => mockClient,
      query: (sql: string) => mockClient.query(sql),
      end: async () => {},
    });

    await pgAdapter.transaction(async () => {
      await deleteOptionalUserTableRow(pgAdapter, 'DELETE FROM missing_optional_table WHERE user_id = ?', 1);
      // Transaction MUST still be healthy (not 25P02 aborted) after 42P01!
      await pgAdapter.prepare('DELETE FROM sessions WHERE user_id = ?').run(1);
    });
    assert.ok(queries.some((q) => /^ROLLBACK TO SAVEPOINT/i.test(q)));

    // 42703 column error MUST NOT be swallowed
    await assert.rejects(
      () =>
        pgAdapter.transaction(async () => {
          await deleteOptionalUserTableRow(pgAdapter, 'DELETE FROM bad_column_table WHERE bogus = ?', 1);
        }),
      /column "bogus" does not exist/
    );
  });

  it('preserves custom windowMs in checkDistributedRateLimit in-memory fallback (M-08)', async () => {
    const origNow = Date.now;
    let fakeNow = 2_000_000_000_000;
    Date.now = () => fakeNow;
    try {
      const bucket = `m08_custom_window_${process.pid}`;
      const first = await checkDistributedRateLimit(bucket, 1, 600_000);
      assert.equal(first.allowed, true);

      // Advance 2 minutes (> default 60s WINDOW_MS, still inside 10-minute custom window)
      fakeNow += 120_000;
      const second = await checkDistributedRateLimit(bucket, 1, 600_000);
      assert.equal(second.allowed, false);
      assert.ok(second.retryAfterSec >= 470, `Expected retryAfterSec >= 470, got ${second.retryAfterSec}`);

      // Advance past 10 minutes -> window resets
      fakeNow += 500_000;
      const third = await checkDistributedRateLimit(bucket, 1, 600_000);
      assert.equal(third.allowed, true);
    } finally {
      Date.now = origNow;
    }
  });

  it('excludes session-based site_demo accounts from client economy cloud sync (M-11 UX)', async () => {
    const { isMemberEconomySyncEligible } = await import(
      '../../src/components/studio/useStudioStageEconomy.ts'
    );
    assert.equal(
      isMemberEconomySyncEligible({ id: 9, isSiteDemo: true, role: 'site_demo' }, false),
      false
    );
    assert.equal(isMemberEconomySyncEligible({ id: 9, role: 'site_demo' }, false), false);
    assert.equal(
      isMemberEconomySyncEligible({ id: 9, isSampleDemo: false, role: 'member' }, false),
      true
    );
  });
});

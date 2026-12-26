import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import vm from 'node:vm';
import { createAiConsentRequiredError } from '../../server/aiProcessingConsent.js';
import {
  MAX_VTON_NO_PICTURE_REFUNDS_PER_DAY,
  checkAndConsumeAiQuota,
} from '../../server/aiQuotaService.js';
import { createDatabaseAdapter } from '../../server/dbAdapter.js';
import { enqueueVtonJob, getVtonJobById } from '../../server/vtonJobService.js';
import { encodeRgbaToPngDataUrl } from '../../server/vtonQcMiddleware.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');
const tempDirs: string[] = [];
/** The job refuses a picture that nobody could see, so a kept one has to be a real one. */
const READABLE_PICTURE = encodeRgbaToPngDataUrl(64, 64, new Uint8ClampedArray(64 * 64 * 4).fill(255));

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

async function createTempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainvtry-vton-step1-'));
  tempDirs.push(dir);
  return createDatabaseAdapter({ dbPath: path.join(dir, 'test.db') });
}

async function waitForTerminalJob(db: unknown, jobId: string) {
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline) {
    const job = await getVtonJobById(db, jobId);
    if (job && (job.status === 'completed' || job.status === 'failed')) {
      return job;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Timed out waiting for job ${jobId}`);
}

describe('vtonJobService completed job quota fields', () => {
  it('writes real quotaCharged, quotaRefunded, and daily-cap skipped reason onto no-picture results', async () => {
    const { db, closeAndFlush } = await createTempDb();
    try {
      const userId = 101;
      const results = [];
      for (let i = 0; i < MAX_VTON_NO_PICTURE_REFUNDS_PER_DAY + 1; i += 1) {
        const requestId = `req-no-pic-${i}`;
        const consumed = await checkAndConsumeAiQuota(db, {
          userId,
          role: 'member',
          subscriptionTier: 'pro',
          feature: 'vton_synthesize',
          units: 1,
          requestId,
        });
        assert.equal(consumed.allowed, true);

        const initial = await enqueueVtonJob(db, {
          userId,
          quotaUnits: 1,
          quotaUserId: userId,
          quotaTier: 'pro',
          quotaRequestId: requestId,
          executor: async () => ({
            ok: true,
            provider: 'flatlay-fallback',
            geminiUsed: false,
            compositeImageUrl: null,
            fallbackReason: 'vton_flatlay_fallback',
          }),
        });
        results.push(await waitForTerminalJob(db, String(initial?.id)));
      }

      const first = results[0];
      assert.equal(first.status, 'completed');
      assert.equal(first.quotaCharged, true);
      assert.equal(first.quotaRefunded, true);
      assert.equal(first.result?.quotaCharged, true);
      assert.equal(first.result?.quotaRefunded, true);
      assert.equal(first.result?.quotaRefundSkippedReason, undefined);

      const capped = results[MAX_VTON_NO_PICTURE_REFUNDS_PER_DAY];
      assert.equal(capped.status, 'completed');
      assert.equal(capped.quotaCharged, true);
      assert.equal(capped.quotaRefunded, false);
      assert.equal(capped.result?.quotaCharged, true);
      assert.equal(capped.result?.quotaRefunded, false);
      assert.equal(capped.result?.quotaRefundSkippedReason, 'daily_refund_limit_exceeded');
    } finally {
      closeAndFlush();
    }
  });

  it('preserves late cache hit quotaCharged and quotaRefunded on both job row and result', async () => {
    const { db, closeAndFlush } = await createTempDb();
    try {
      const refundedInitial = await enqueueVtonJob(db, {
        userId: 202,
        quotaUnits: 1,
        quotaUserId: 202,
        quotaTier: 'pro',
        quotaRequestId: 'late-cache-refunded',
        executor: async () => ({
          ok: true,
          cached: true,
          provider: 'gemini-vton',
          geminiUsed: true,
          compositeImageUrl: READABLE_PICTURE,
          quotaCharged: false,
          quotaRefunded: true,
        }),
      });
      const refundedJob = await waitForTerminalJob(db, String(refundedInitial?.id));
      assert.equal(refundedJob.quotaCharged, false);
      assert.equal(refundedJob.quotaRefunded, true);
      assert.equal(refundedJob.result?.quotaCharged, false);
      assert.equal(refundedJob.result?.quotaRefunded, true);

      const chargedInitial = await enqueueVtonJob(db, {
        userId: 202,
        quotaUnits: 1,
        quotaUserId: 202,
        quotaTier: 'pro',
        quotaRequestId: 'late-cache-charged',
        executor: async () => ({
          ok: true,
          cached: true,
          provider: 'gemini-vton',
          geminiUsed: true,
          compositeImageUrl: READABLE_PICTURE,
          quotaCharged: true,
          quotaRefunded: false,
          quotaRefundSkippedReason: 'refund_error',
        }),
      });
      const chargedJob = await waitForTerminalJob(db, String(chargedInitial?.id));
      assert.equal(chargedJob.quotaCharged, true);
      assert.equal(chargedJob.quotaRefunded, false);
      assert.equal(chargedJob.result?.quotaCharged, true);
      assert.equal(chargedJob.result?.quotaRefunded, false);
      assert.equal(chargedJob.result?.quotaRefundSkippedReason, 'refund_error');
    } finally {
      closeAndFlush();
    }
  });
});

describe('vtonRouter tryServeCachedVtonDirect live consent re-check', () => {
  function loadTryServeCachedVtonDirect(deps: {
    cached: Record<string, unknown> | null;
    telemetryEvents: unknown[];
  }) {
    const routerSrc = fs.readFileSync(path.join(REPO_ROOT, 'server/vtonRouter.js'), 'utf8');
    const start = routerSrc.indexOf('  async function tryServeCachedVtonDirect(');
    const end = routerSrc.indexOf('\n  async function tryServeCachedVtonJob(', start);
    assert.ok(start > 0 && end > start);
    const snippet = `${routerSrc.slice(start, end)}\ntryServeCachedVtonDirect`;
    return vm.runInNewContext(snippet, {
      lookupPreQuotaCachedResult: async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        return deps.cached;
      },
      evaluateCachedVtonQc: () => ({ accepted: true, qcFields: { qcPassed: true } }),
      options: { maxQcAttempts: 3 },
      targetDb: {},
      VTON_TELEMETRY_FEATURES: { finalize: 'finalize' },
      recordVtonTelemetryEvent: async (_db: unknown, payload: unknown) => {
        deps.telemetryEvents.push(payload);
      },
    }) as (req: Record<string, unknown>, res: Record<string, unknown>, next: (err?: unknown) => unknown) => Promise<unknown>;
  }

  it('forwards consent withdrawal error instead of serving the cached picture after a slow read', async () => {
    const telemetryEvents: unknown[] = [];
    const handler = loadTryServeCachedVtonDirect({
      cached: { ok: true, provider: 'gemini-vton', compositeImageUrl: 'data:image/png;base64,AA==' },
      telemetryEvents,
    });
    const nextCalls: unknown[] = [];
    let statusSent: number | null = null;
    let bodySent: unknown = null;
    let consentChecks = 0;

    await handler(
      {
        aborted: false,
        vtonAuth: { userRow: { id: 7 } },
        vtonSynthesisParams: {
          assertLiveConsent: async () => {
            consentChecks += 1;
            throw createAiConsentRequiredError();
          },
        },
      },
      {
        destroyed: false,
        writableEnded: false,
        setHeader: () => {},
        status: (code: number) => {
          statusSent = code;
          return {
            json: (body: unknown) => {
              bodySent = body;
              return body;
            },
          };
        },
      },
      (err?: unknown) => {
        nextCalls.push(err);
      }
    );

    assert.equal(consentChecks, 1);
    assert.equal(nextCalls.length, 1);
    assert.equal((nextCalls[0] as { code?: string })?.code, 'AI_CONSENT_REQUIRED');
    assert.equal(statusSent, null);
    assert.equal(bodySent, null);
    assert.equal(telemetryEvents.length, 0);
  });

  it('serves the cached answer when live consent is still valid after the slow read', async () => {
    const telemetryEvents: unknown[] = [];
    const handler = loadTryServeCachedVtonDirect({
      cached: { ok: true, provider: 'gemini-vton', compositeImageUrl: 'data:image/png;base64,AA==' },
      telemetryEvents,
    });
    const nextCalls: unknown[] = [];
    const captured: {
      status: number | null;
      body: Record<string, unknown> | null;
      headers: Map<string, string>;
    } = { status: null, body: null, headers: new Map() };
    let consentChecks = 0;

    await handler(
      {
        aborted: false,
        vtonAuth: { userRow: { id: 7 } },
        vtonSynthesisParams: {
          assertLiveConsent: async () => {
            consentChecks += 1;
          },
        },
      },
      {
        destroyed: false,
        writableEnded: false,
        setHeader: (k: string, v: string) => {
          captured.headers.set(k, v);
        },
        status: (code: number) => {
          captured.status = code;
          return {
            json: (body: Record<string, unknown>) => {
              captured.body = body;
              return body;
            },
          };
        },
      },
      (err?: unknown) => {
        nextCalls.push(err);
      }
    );

    assert.equal(consentChecks, 1);
    assert.equal(nextCalls.length, 0);
    assert.equal(captured.headers.get('Cache-Control'), 'private, no-store');
    assert.equal(captured.status, 200);
    assert.equal(captured.body?.cached, true);
    assert.equal(captured.body?.quotaCharged, false);
    assert.equal(telemetryEvents.length, 1);
  });

  it('stops without sending a response if the client disconnects during the live consent check', async () => {
    const telemetryEvents: unknown[] = [];
    const handler = loadTryServeCachedVtonDirect({
      cached: { ok: true, provider: 'gemini-vton', compositeImageUrl: 'data:image/png;base64,AA==' },
      telemetryEvents,
    });
    const res = {
      destroyed: false,
      writableEnded: false,
      setHeader: () => {
        throw new Error('should not set headers after disconnect');
      },
      status: () => {
        throw new Error('should not send status after disconnect');
      },
    };
    const nextCalls: unknown[] = [];

    await handler(
      {
        aborted: false,
        vtonAuth: { userRow: { id: 7 } },
        vtonSynthesisParams: {
          assertLiveConsent: async () => {
            res.destroyed = true;
          },
        },
      },
      res,
      (err?: unknown) => {
        nextCalls.push(err);
      }
    );

    assert.equal(nextCalls.length, 0);
    assert.equal(telemetryEvents.length, 0);
  });
});

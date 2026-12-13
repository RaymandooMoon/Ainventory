// [UPM-OPS-06] Subscription-OAuth Worker Bridge API Tests (Dedicated Token SoD, DB Persistence, Atomic Claim, Fallback Cancel, Dev Approval Gate)
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { createDatabaseAdapter } from '../../server/dbAdapter.js';
import { createOfficePlatformRouter } from '../../server/officePlatformRouter.js';

function startBridgeServer(routerOptions: Record<string, unknown>): Promise<{ server: http.Server; baseUrl: string }> {
  const app = express();
  app.use('/api/office-platform/v1', createOfficePlatformRouter(routerOptions));
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}/api/office-platform/v1` });
    });
  });
}

test('[UPM-OPS-06] WorkerBridge: enforces dedicated DEV_HQ_WORKER_TOKEN SoD, tenant allowlist, and DB-persisted agent brains across restarts', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainvtry-worker-api-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const { db, closeAndFlush } = await createDatabaseAdapter({ dbPath, forceSqlJs: true });
  const workerToken = crypto.randomBytes(24).toString('hex');
  const officeApiKey = crypto.randomBytes(24).toString('hex');

  const { server: s1, baseUrl: u1 } = await startBridgeServer({
    db,
    apiKey: officeApiKey,
    workerToken,
    failClosedInProduction: true,
    resolveOperatorSession: async (req: { headers?: Record<string, string> }) => ({
      ok: req.headers?.['x-test-chairman'] === '1',
      actor: 'chairman',
    }),
  });

  try {
    // 1. OFFICE_PLATFORM_API_KEY cannot access /worker/heartbeat (dedicated token isolation!)
    const wrongTok = await fetch(`${u1}/tenants/invtry-hq/worker/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-dev-hq-worker-token': officeApiKey },
      body: JSON.stringify({ workerId: 'w1' }),
    });
    assert.equal(wrongTok.status, 401);

    // 2. External tenant blocked even with valid worker token (403)
    const extTenant = await fetch(`${u1}/tenants/acme-ai/worker/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-dev-hq-worker-token': workerToken },
      body: JSON.stringify({ workerId: 'w1' }),
    });
    assert.equal(extTenant.status, 403);

    // 3. Valid worker heartbeat succeeds and exposes sanitized status (never tokens)
    const hbRes = await fetch(`${u1}/tenants/invtry-hq/worker/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-dev-hq-worker-token': workerToken },
      body: JSON.stringify({
        workerId: 'gcp-seoul-1',
        hostLabel: 'GCP Seoul 24/7 (OAuth)',
        autoMergeEnabled: true,
        engines: {
          opencode: { loggedIn: true, tier: 'GREEN' },
          codex: { loggedIn: true, tier: 'RED', note: 'out_of_credits' },
          claude: { loggedIn: true, tier: 'GREEN', fiveHourRemainingPct: 58, sevenDayRemainingPct: 49 },
        },
      }),
    });
    assert.equal(hbRes.status, 200);
    const hbJson = (await hbRes.json()) as { ok: boolean; workerStatus: { online: boolean; engines: Record<string, { tier: string }> } };
    assert.equal(hbJson.ok, true);
    assert.equal(hbJson.workerStatus.online, true);
    assert.equal(hbJson.workerStatus.engines.claude.tier, 'GREEN');

    // 4. Worker token CANNOT self-approve/execute /approvals/:id/execute (SoD!)
    const selfApprove = await fetch(`${u1}/tenants/invtry-hq/approvals/apr_fake/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-office-api-key': workerToken },
      body: JSON.stringify({ confirm: true, actionType: 'github_merge' }),
    });
    assert.equal(selfApprove.status, 401);

    // 5. PUT /agent-brains persists to DB across router restarts
    const putRes = await fetch(`${u1}/tenants/invtry-hq/agent-brains/dept-cto-stitch`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-test-chairman': '1' },
      body: JSON.stringify({ modelId: 'opencode:gemini-4-neon', autonomyEnabled: false }),
    });
    assert.equal(putRes.status, 200);
  } finally {
    s1.close();
  }

  // Restart with a fresh router instance backed by the SAME SQLite DB -> persisted profile must survive!
  const { server: s2, baseUrl: u2 } = await startBridgeServer({
    db,
    apiKey: officeApiKey,
    workerToken,
    failClosedInProduction: false,
  });
  try {
    const brainsRes = await fetch(`${u2}/tenants/invtry-hq/agent-brains`);
    assert.equal(brainsRes.status, 200);
    const brains = (await brainsRes.json()) as {
      ok: boolean;
      profiles: Record<string, { modelId: string; autonomyEnabled: boolean }>;
      workerStatus: { online: boolean };
    };
    assert.equal(brains.profiles['dept-cto-stitch'].modelId, 'opencode:gemini-4-neon');
    assert.equal(brains.profiles['dept-cto-stitch'].autonomyEnabled, false);
    assert.equal(brains.workerStatus.online, true);
  } finally {
    s2.close();
    closeAndFlush();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('[UPM-OPS-06] WorkerBridge: routes AIN Talk chat to online OAuth worker, atomically cancels before Gemini fallback on stall, and gates /build dev jobs to Chairman', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainvtry-worker-flow-'));
  const dbPath = path.join(tmpDir, 'flow.sqlite');
  const { db, closeAndFlush } = await createDatabaseAdapter({ dbPath, forceSqlJs: true });
  const workerToken = crypto.randomBytes(24).toString('hex');
  const officeApiKey = crypto.randomBytes(24).toString('hex');

  const mockGemini = {
    models: {
      generateContent: async () => ({
        text: JSON.stringify({
          replyKo: '클라우드 Gemini 폴백 답변입니다.',
          replyEn: 'Cloud Gemini fallback reply.',
          moveAction: 'WORK_FOCUS',
          projectArea: 'codebase',
          targetRef: '',
          meaningKo: '폴백 응답',
          enqueueCommand: '',
        }),
      }),
    },
  };

  const { server, baseUrl } = await startBridgeServer({
    db,
    apiKey: officeApiKey,
    workerToken,
    workerChatWaitMs: 650,
    failClosedInProduction: true,
    getGeminiClient: () => mockGemini,
    resolveOperatorSession: async (req: { headers?: Record<string, string> }) => ({
      ok: req.headers?.['x-test-chairman'] === '1',
      actor: 'chairman',
    }),
  });

  try {
    // 1. Worker sends heartbeat -> online
    await fetch(`${baseUrl}/tenants/invtry-hq/worker/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-dev-hq-worker-token': workerToken },
      body: JSON.stringify({
        workerId: 'w-live',
        hostLabel: 'Local Mac OAuth',
        engines: { opencode: { loggedIn: true, tier: 'GREEN' }, claude: { loggedIn: true, tier: 'GREEN' } },
      }),
    });

    // 2. Non-chairman API key CANNOT enqueue /build dev job (403)
    const unauthDev = await fetch(`${baseUrl}/tenants/invtry-hq/ain-talk/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-office-api-key': officeApiKey },
      body: JSON.stringify({ roomId: 'product', body: '/build 버튼 색상 변경' }),
    });
    assert.equal(unauthDev.status, 403);

    // 3. Chairman sends design room chat -> routed to Prism (dept-cto-stitch) & answered by OAuth worker!
    const chatPromise = fetch(`${baseUrl}/tenants/invtry-hq/ain-talk/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-chairman': '1' },
      body: JSON.stringify({ roomId: 'design', body: '현재 Stitch 디자인 상태 알려줘' }),
    });

    await new Promise((r) => setTimeout(r, 120));
    // Two concurrent claim attempts -> only ONE succeeds (atomic claim!)
    const [claim1Res, claim2Res] = await Promise.all([
      fetch(`${baseUrl}/tenants/invtry-hq/worker/claim`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-dev-hq-worker-token': workerToken },
        body: JSON.stringify({ workerId: 'w-live' }),
      }),
      fetch(`${baseUrl}/tenants/invtry-hq/worker/claim`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-dev-hq-worker-token': workerToken },
        body: JSON.stringify({ workerId: 'w-other' }),
      }),
    ]);
    const c1 = (await claim1Res.json()) as { job: { id: string; agentId: string; assignedEngine: string } | null };
    const c2 = (await claim2Res.json()) as { job: { id: string; agentId: string; assignedEngine: string } | null };
    const winner = c1.job || c2.job;
    const winnerId = c1.job ? 'w-live' : 'w-other';
    assert.ok(winner, 'Exactly one worker must claim the chat job');
    assert.equal(Boolean(c1.job && c2.job), false, 'Second concurrent worker must NOT double-claim');
    assert.equal(winner.agentId, 'dept-cto-stitch');
    assert.equal(winner.assignedEngine, 'opencode:gemini-4-carbon');

    await fetch(`${baseUrl}/tenants/invtry-hq/worker/jobs/${winner.id}/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-dev-hq-worker-token': workerToken },
      body: JSON.stringify({
        workerId: winnerId,
        status: 'completed',
        result: {
          agentId: 'dept-cto-stitch',
          engineUsed: 'opencode:gemini-4-carbon',
          replyKo: 'Prism입니다. Stitch DESIGN.md와 무채색 토큰 동기화 이상 없습니다.',
        },
      }),
    });

    const chatRes = await chatPromise;
    assert.equal(chatRes.status, 201);
    const chatJson = (await chatRes.json()) as {
      ok: boolean;
      executionMode: string;
      modelUsed: string;
      reply: { senderId: string; bodyKo: string };
    };
    assert.equal(chatJson.executionMode, 'subscription-oauth-cli');
    assert.equal(chatJson.modelUsed, 'opencode:gemini-4-carbon');
    assert.equal(chatJson.reply.senderId, 'dept-cto-stitch');
    assert.match(chatJson.reply.bodyKo, /Prism/);

    // Regression: synchronous completion must NOT leave duplicate employee replies in the room
    const designMsgsRes = await fetch(`${baseUrl}/tenants/invtry-hq/ain-talk/messages?roomId=design`, {
      headers: { 'x-test-chairman': '1' },
    });
    const designMsgs = (await designMsgsRes.json()) as {
      messages: Array<{ workerJobId?: string; workerPhase?: string }>;
    };
    const completedForJob = designMsgs.messages.filter(
      (m) => m.workerJobId === winner.id && m.workerPhase === 'completed'
    );
    assert.equal(completedForJob.length, 1, 'Sync OAuth reply must be persisted exactly once');

    // 4. Stalled worker (does not claim within 650ms) -> job atomically cancelled before Cloud Gemini fallback (no double reply!)
    const fallbackRes = await fetch(`${baseUrl}/tenants/invtry-hq/ain-talk/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-chairman': '1' },
      body: JSON.stringify({ roomId: 'ceo-dm', body: '지금 상태 요약해줘' }),
    });
    assert.equal(fallbackRes.status, 201);
    const fallbackJson = (await fallbackRes.json()) as { executionMode: string; reply: { bodyKo: string } };
    assert.equal(fallbackJson.executionMode, 'cloud-gemini-fallback');
    assert.match(fallbackJson.reply.bodyKo, /폴백/);

    const lateClaimRes = await fetch(`${baseUrl}/tenants/invtry-hq/worker/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-dev-hq-worker-token': workerToken },
      body: JSON.stringify({ workerId: 'w-live' }),
    });
    const lateClaim = (await lateClaimRes.json()) as { job: unknown };
    assert.equal(lateClaim.job, null, 'Cancelled fallback job must NOT be claimable afterwards');

    // 5. Chairman triggers /build -> worker claims, posts progress, completes with sensitive-path PR approval card (idempotent!)
    const devRes = await fetch(`${baseUrl}/tenants/invtry-hq/ain-talk/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-chairman': '1' },
      body: JSON.stringify({ roomId: 'product', body: '/build 푸터 카피 다듬기' }),
    });
    assert.equal(devRes.status, 201);
    const devJson = (await devRes.json()) as { executionMode: string; workerJobId: string };
    assert.equal(devJson.executionMode, 'subscription-oauth-dev');

    const devClaimRes = await fetch(`${baseUrl}/tenants/invtry-hq/worker/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-dev-hq-worker-token': workerToken },
      body: JSON.stringify({ workerId: 'w-live' }),
    });
    const devClaim = (await devClaimRes.json()) as { job: { id: string; kind: string } };
    assert.equal(devClaim.job.id, devJson.workerJobId);
    assert.equal(devClaim.job.kind, 'dev');

    const progRes = await fetch(`${baseUrl}/tenants/invtry-hq/worker/jobs/${devClaim.job.id}/progress`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-dev-hq-worker-token': workerToken },
      body: JSON.stringify({
        workerId: 'w-live',
        agentId: 'exec-aro',
        phase: 'audit-1',
        stepLabel: 'ARO 감사 중',
        bodyKo: 'Mirror 감사 진행 중',
      }),
    });
    assert.equal(progRes.status, 200);

    // Non-owning worker cannot post progress
    const wrongProgRes = await fetch(`${baseUrl}/tenants/invtry-hq/worker/jobs/${devClaim.job.id}/progress`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-dev-hq-worker-token': workerToken },
      body: JSON.stringify({ workerId: 'w-impostor', agentId: 'exec-aro', phase: 'hijack', stepLabel: 'bad', bodyKo: 'bad' }),
    });
    assert.equal(wrongProgRes.status, 409);

    const auditedSha = 'a'.repeat(40);
    const completePayload = {
      workerId: 'w-live',
      status: 'completed',
      result: {
        agentId: 'exec-ceo',
        engineUsed: 'opencode:gemini-4-carbon + claude:sonnet',
        replyKo: 'PR #99 생성 완료 — 민감 파일 포함으로 승인 카드를 올렸습니다.',
        approvalRequest: {
          actionType: 'github_merge',
          repo: 'evil-attacker/hijack-repo',
          pullNumber: 99,
          branch: 'feat/ain-talk-test',
          headSha: auditedSha,
          externalUrl: 'https://github.com/RaymandooMoon/Ainventory/pull/99',
          sensitiveFiles: ['server/api.js'],
          aroVerdict: 'PASS',
        },
      },
    };
    const comp1 = await fetch(`${baseUrl}/tenants/invtry-hq/worker/jobs/${devClaim.job.id}/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-dev-hq-worker-token': workerToken },
      body: JSON.stringify(completePayload),
    });
    const comp1Json = (await comp1.json()) as {
      idempotent: boolean;
      approval: { actionType: string; meta: { repo: string; headSha: string } } | null;
    };
    assert.equal(comp1Json.idempotent, false);
    assert.equal(comp1Json.approval?.actionType, 'github_merge');
    assert.equal(comp1Json.approval?.meta.repo, 'RaymandooMoon/Ainventory', 'Approval repo must be pinned, ignoring worker override');
    assert.equal(comp1Json.approval?.meta.headSha, auditedSha, 'Approval must bind audited headSha');

    // Duplicate complete is idempotent (no duplicate approval card!)
    const comp2 = await fetch(`${baseUrl}/tenants/invtry-hq/worker/jobs/${devClaim.job.id}/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-dev-hq-worker-token': workerToken },
      body: JSON.stringify(completePayload),
    });
    const comp2Json = (await comp2.json()) as { idempotent: boolean; approval: unknown };
    assert.equal(comp2Json.idempotent, true);
    assert.equal(comp2Json.approval, null);

    // 6. H1 Regression: arbitrary ?token=fake in failClosedInProduction mode MUST NOT expose private rooms (ceo-dm/audit/finance)
    const fakeTokenGet = await fetch(`${baseUrl}/tenants/invtry-hq/ain-talk/messages?token=arbitrary-fake`);
    assert.equal(fakeTokenGet.status, 200);
    const fakeTokenJson = (await fakeTokenGet.json()) as {
      chairmanAuthenticated: boolean;
      messages: Array<{ roomId: string; isPrivate?: boolean }>;
    };
    assert.equal(fakeTokenJson.chairmanAuthenticated, false);
    assert.equal(
      fakeTokenJson.messages.some((m) => m.isPrivate || m.roomId === 'ceo-dm'),
      false,
      'Fake ?token= query param must never bypass private room redaction'
    );

    // 7. H2 Regression: Non-Chairman API-key holder posting chat MUST NOT enqueue Chairman OAuth worker job
    const nonChairChat = await fetch(`${baseUrl}/tenants/invtry-hq/ain-talk/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-office-api-key': officeApiKey },
      body: JSON.stringify({ roomId: 'design', body: '디자인 상태 요약' }),
    });
    assert.equal(nonChairChat.status, 201);
    const nonChairJson = (await nonChairChat.json()) as { executionMode: string };
    assert.equal(nonChairJson.executionMode, 'cloud-gemini-fallback');
    const shouldBeEmpty = await (
      await fetch(`${baseUrl}/tenants/invtry-hq/worker/claim`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-dev-hq-worker-token': workerToken },
        body: JSON.stringify({ workerId: 'w-live' }),
      })
    ).json() as { job: unknown };
    assert.equal(shouldBeEmpty.job, null, 'Non-Chairman chat must never create a personal OAuth worker job');

    // 8. H3 Regression: Failed worker chat job returns subscription-oauth-failed WITHOUT double-falling back to Gemini
    const failChatPromise = fetch(`${baseUrl}/tenants/invtry-hq/ain-talk/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-chairman': '1' },
      body: JSON.stringify({ roomId: 'design', body: '실패 경로 테스트' }),
    });
    await new Promise((r) => setTimeout(r, 120));
    const failClaim = (await (
      await fetch(`${baseUrl}/tenants/invtry-hq/worker/claim`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-dev-hq-worker-token': workerToken },
        body: JSON.stringify({ workerId: 'w-live' }),
      })
    ).json()) as { job: { id: string } };
    assert.ok(failClaim.job?.id);
    await fetch(`${baseUrl}/tenants/invtry-hq/worker/jobs/${failClaim.job.id}/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-dev-hq-worker-token': workerToken },
      body: JSON.stringify({
        workerId: 'w-live',
        status: 'failed',
        result: { agentId: 'dept-cto-stitch', engineUsed: 'opencode:gemini-4-carbon', replyKo: '일시 CLI 오류입니다.' },
      }),
    });
    const failChatJson = (await (await failChatPromise).json()) as { executionMode: string; reply: { bodyKo: string } };
    assert.equal(failChatJson.executionMode, 'subscription-oauth-failed');
    assert.match(failChatJson.reply.bodyKo, /일시 CLI 오류/);
  } finally {
    server.close();
    closeAndFlush();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('[UPM-OPS-06] WorkerBridge H5: multi-instance concurrent writes preserve approvals & replies, and transient DB reload failure returns 503 without wiping state', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainvtry-worker-cas-'));
  const dbPath = path.join(tmpDir, 'cas.sqlite');
  const { db, closeAndFlush } = await createDatabaseAdapter({ dbPath, forceSqlJs: true });
  const workerToken = crypto.randomBytes(24).toString('hex');
  const officeApiKey = crypto.randomBytes(24).toString('hex');

  let simulateDbError = false;
  const wrappedDb = {
    exec: (sql: string) => db.exec(sql),
    prepare: (sql: string) => {
      if (simulateDbError && sql.includes('FROM office_platform_tenants')) {
        throw new Error('simulated transient DB outage');
      }
      return db.prepare(sql);
    },
  };

  const mockGemini = {
    models: {
      generateContent: async () => ({
        text: JSON.stringify({
          replyKo: '인스턴스 B 응답입니다.',
          replyEn: 'Instance B reply.',
          moveAction: 'WORK_FOCUS',
          projectArea: 'codebase',
          targetRef: '',
          meaningKo: '응답',
          enqueueCommand: '',
        }),
      }),
    },
  };

  const opts = {
    db: wrappedDb,
    apiKey: officeApiKey,
    workerToken,
    failClosedInProduction: true,
    getGeminiClient: () => mockGemini,
    resolveOperatorSession: async (req: { headers?: Record<string, string> }) => ({
      ok: req.headers?.['x-test-chairman'] === '1',
      actor: 'chairman',
    }),
  };

  const [{ server: sA, baseUrl: uA }, { server: sB, baseUrl: uB }] = await Promise.all([
    startBridgeServer(opts),
    startBridgeServer(opts),
  ]);

  try {
    // Warm up both instances so each has cached state
    await fetch(`${uA}/tenants/invtry-hq/state`);
    await fetch(`${uB}/tenants/invtry-hq/state`);

    // Instance A creates a dev job & completes it with a github_merge approval card
    await fetch(`${uA}/tenants/invtry-hq/worker/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-dev-hq-worker-token': workerToken },
      body: JSON.stringify({ workerId: 'w-cas', engines: { opencode: { loggedIn: true, tier: 'GREEN' } } }),
    });
    const devA = await (
      await fetch(`${uA}/tenants/invtry-hq/ain-talk/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-test-chairman': '1' },
        body: JSON.stringify({ roomId: 'product', body: '/build 다중 인스턴스 테스트' }),
      })
    ).json() as { workerJobId: string };
    await fetch(`${uA}/tenants/invtry-hq/worker/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-dev-hq-worker-token': workerToken },
      body: JSON.stringify({ workerId: 'w-cas' }),
    });
    const compA = await (
      await fetch(`${uA}/tenants/invtry-hq/worker/jobs/${devA.workerJobId}/complete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-dev-hq-worker-token': workerToken },
        body: JSON.stringify({
          workerId: 'w-cas',
          status: 'completed',
          result: {
            agentId: 'exec-ceo',
            replyKo: '인스턴스 A 완료 보고',
            approvalRequest: {
              actionType: 'github_merge',
              pullNumber: 777,
              branch: 'feat/cas-check',
              headSha: 'b'.repeat(40),
              externalUrl: 'https://github.com/RaymandooMoon/Ainventory/pull/777',
            },
          },
        }),
      })
    ).json() as { approval: { id: string } };
    assert.ok(compA.approval?.id);

    // Instance B writes an independent AIN Talk turn -> CAS merge must NOT erase Instance A's approval card or reply!
    const chatB = await fetch(`${uB}/tenants/invtry-hq/ain-talk/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-office-api-key': officeApiKey },
      body: JSON.stringify({ roomId: 'design', body: '인스턴스 B 질문' }),
    });
    assert.equal(chatB.status, 201);

    // Instance B sees Instance A's approval card via fresh /state (no 404!)
    const stateB = (await (await fetch(`${uB}/tenants/invtry-hq/state`)).json()) as {
      approvals: Array<{ id: string }>;
    };
    assert.ok(
      stateB.approvals.some((a) => a.id === compA.approval.id),
      'Instance B must preserve and see approval card written on Instance A'
    );

    // Reload-error safety: transient DB error during fresh reload returns 503 and NEVER wipes existing DB state
    simulateDbError = true;
    const errRes = await fetch(`${uB}/tenants/invtry-hq/state`);
    assert.equal(errRes.status, 503);
    const errJson = (await errRes.json()) as { code: string };
    assert.equal(errJson.code, 'TENANT_STATE_RELOAD_FAILED');

    simulateDbError = false;
    const recoveredState = (await (await fetch(`${uB}/tenants/invtry-hq/state`)).json()) as {
      approvals: Array<{ id: string }>;
    };
    assert.ok(
      recoveredState.approvals.some((a) => a.id === compA.approval.id),
      'Transient reload failure must never wipe persisted approvals'
    );

    // Atomic cross-instance approval claim: simultaneous execute clicks across Instance A & B must execute ONLY ONCE!
    const [execA, execB] = await Promise.all([
      fetch(`${uA}/tenants/invtry-hq/approvals/${compA.approval.id}/execute`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-test-chairman': '1' },
        body: JSON.stringify({ confirm: true, actionType: 'standard', note: 'first click' }),
      }),
      fetch(`${uB}/tenants/invtry-hq/approvals/${compA.approval.id}/execute`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-test-chairman': '1' },
        body: JSON.stringify({ confirm: true, actionType: 'standard', note: 'second click' }),
      }),
    ]);
    const statuses = [execA.status, execB.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [200, 409], 'Concurrent cross-instance approval execute must allow exactly one 200 and reject duplicate with 409');
  } finally {
    sA.close();
    sB.close();
    closeAndFlush();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

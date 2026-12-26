import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import {
  ATELIER_CATALOG_ID,
  applyA2uiMessages,
  createInitialA2uiStoreState,
  resolveA2uiValue,
  validateA2uiMessage,
} from '../../src/a2ui/index.ts';
import { AIN_TALK_MAX_ATTACHMENT_DATA_URL_CHARS } from '../../src/shared/ainTalkAttachment.js';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-wave2-api-test-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'wave2.db');
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';
delete process.env.CBT_INVITE_GATE_ENABLED;
delete process.env.RESEND_API_KEY;
process.env.DEV_HQ_CHAIRMAN_TOKEN = ['wave2', 'chair', 'token', 'secret', '2026', 'guard'].join('_');
process.env.DEV_HQ_APPROVAL_SIGNING_SECRET = ['wave2', 'approval', 'signing', 'secret', '2026', 'guard'].join('_');
process.env.CBT_BATCH_API_TOKEN = ['wave2', 'cbt', 'batch', 'token', '2026', 'guard'].join('_');

const [
  { default: express },
  dbMod,
  { createApiRouter },
  { createFeedbackReport, ensureCbtFeedbackTable },
  { ensureScaleGuardTables },
  { ensureDevHqTables, registerDevHqRoutes },
] = await Promise.all([
  import('express'),
  import('../../server/db.js'),
  import('../../server/api.js'),
  import('../../server/cbtFeedbackService.js'),
  import('../../server/rateLimitStore.js'),
  import('../../server/devHqRouter.js'),
]);

function parseSseFrames(raw: string): Array<{ event: string; data: Record<string, unknown> }> {
  const frames: Array<{ event: string; data: Record<string, unknown> }> = [];
  for (const chunk of raw.split(/\r?\n\r?\n/)) {
    const trimmed = chunk.trim();
    if (!trimmed) continue;
    let event = 'message';
    const dataLines: string[] = [];
    for (const line of trimmed.split(/\r?\n/)) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    }
    if (dataLines.length > 0) {
      frames.push({ event, data: JSON.parse(dataLines.join('\n')) });
    }
  }
  return frames;
}

function assertValidResolvedA2ui(messages: unknown[]) {
  assert.ok(Array.isArray(messages) && messages.length > 0);
  for (const msg of messages) {
    const check = validateA2uiMessage(msg);
    assert.equal(check.ok, true, `A2UI invalid: ${check.error?.code} — ${check.error?.message}`);
  }
  const store = applyA2uiMessages(createInitialA2uiStoreState(), messages as never);
  for (const surface of Object.values(store.surfaces)) {
    for (const node of Object.values(surface.componentsById)) {
      for (const [k, v] of Object.entries(node)) {
        if (v && typeof v === 'object' && !Array.isArray(v) && '@path' in (v as Record<string, unknown>)) {
          const resolved = resolveA2uiValue(v, surface.dataModel);
          assert.notEqual(resolved, undefined, `Unresolved @path on ${node.component}#${node.id}.${k}`);
        }
      }
    }
  }
}

describe('[UPM-OPS-05] Wave 2 AIN Talk SSE Stream, CISA Tier-1 Masking, CSRF & Atomic Approval API', () => {
  let server: http.Server;
  let baseUrl = '';
  let prodServer: http.Server;
  let prodBaseUrl = '';
  let dispatchCalls = 0;
  let nextGithubDispatchStatus = 204;
  let lastDispatchBody: Record<string, unknown> | null = null;
  const chairmanToken = process.env.DEV_HQ_CHAIRMAN_TOKEN!;
  const signingSecret = process.env.DEV_HQ_APPROVAL_SIGNING_SECRET!;

  before(async () => {
    await dbMod.initDb();
    await ensureScaleGuardTables(dbMod.default);
    await ensureDevHqTables(dbMod.default);

    const app = express();
    app.use(express.json());
    const router = express.Router();
    registerDevHqRoutes(router, {
      db: dbMod.default,
      env: {
        NODE_ENV: 'test',
        CHAIRMAN_EMAIL: 'raymond@ainvtry.com',
        DEV_HQ_CHAIRMAN_TOKEN: chairmanToken,
        DEV_HQ_APPROVAL_SIGNING_SECRET: signingSecret,
        GITHUB_ACTIONS_DISPATCH_TOKEN: 'ghp_wave2_unit_test_dispatch_token_1234',
        GITHUB_REPOSITORY: 'RaymandooMoon/Ainventory',
        PUBLIC_APP_URL: 'https://ainvtry.com',
      },
      resolveOptionalSessionUser: async (req: { headers?: Record<string, unknown> }) => {
        if (req.headers?.['x-test-cookie-chairman'] === '1') {
          return { id: 1, email: 'raymond@ainvtry.com', role: 'admin' };
        }
        return null;
      },
      fetchImpl: (async (url: string | URL, init?: RequestInit) => {
        if (String(url).includes('/actions/workflows/ain-talk-approved-dev-deploy.yml/dispatches')) {
          dispatchCalls += 1;
          try {
            lastDispatchBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
          } catch {
            lastDispatchBody = null;
          }
          const status = nextGithubDispatchStatus;
          return { ok: status >= 200 && status < 300, status, json: async () => ({}) } as Response;
        }
        return { ok: true, status: 204, json: async () => ({}) } as Response;
      }) as typeof fetch,
    });
    app.use('/api', router);
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;

    // Production fail-closed server with NO signing secret (only telemetry token present) — [C-1]
    const prodApp = express();
    prodApp.use(express.json());
    const prodRouter = express.Router();
    registerDevHqRoutes(prodRouter, {
      db: dbMod.default,
      env: {
        NODE_ENV: 'production',
        CHAIRMAN_EMAIL: 'raymond@ainvtry.com',
        DEV_HQ_AGENT_TELEMETRY_TOKEN: 'telemetry_token_only_must_never_sign_approvals_123456',
      },
      resolveOptionalSessionUser: async (req: { headers?: Record<string, unknown> }) => {
        if (req.headers?.['x-prod-chair'] === '1') {
          return { id: 1, email: 'raymond@ainvtry.com', role: 'admin' };
        }
        return null;
      },
      fetchImpl: (async () => ({ ok: true, status: 204, json: async () => ({}) }) as Response) as typeof fetch,
    });
    prodApp.use('/api', prodRouter);
    prodServer = http.createServer(prodApp);
    await new Promise<void>((resolve) => prodServer.listen(0, '127.0.0.1', () => resolve()));
    const prodAddr = prodServer.address();
    prodBaseUrl = `http://127.0.0.1:${typeof prodAddr === 'object' && prodAddr ? prodAddr.port : 0}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await new Promise<void>((resolve) => prodServer.close(() => resolve()));
  });

  it('rejects unauthenticated and invalid requests on POST /api/dev-hq/ain-talk/stream', async () => {
    const unauthRes = await fetch(`${baseUrl}/api/dev-hq/ain-talk/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomId: 'all-hands', body: 'test' }),
    });
    assert.equal(unauthRes.status, 403);
    const unauthData = await unauthRes.json();
    assert.equal(unauthData.code, 'CHAIRMAN_AUTH_REQUIRED');

    const badRoomRes = await fetch(`${baseUrl}/api/dev-hq/ain-talk/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Chairman-Token': chairmanToken },
      body: JSON.stringify({ roomId: 'nonexistent-room', body: 'test' }),
    });
    assert.equal(badRoomRes.status, 400);
    assert.equal((await badRoomRes.json()).code, 'INVALID_ROOM_ID');

    const emptyBodyRes = await fetch(`${baseUrl}/api/dev-hq/ain-talk/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Chairman-Token': chairmanToken },
      body: JSON.stringify({ roomId: 'all-hands', body: '   ' }),
    });
    assert.equal(emptyBodyRes.status, 400);
    assert.equal((await emptyBodyRes.json()).code, 'EMPTY_MESSAGE');
  });

  it('fails closed in production when approval signing secret is missing (C-1) and sets strict anti-clickjacking headers (H-4)', async () => {
    const expMs = Date.now() + 60_000;
    const forgedFallbackSig = crypto
      .createHmac('sha256', 'dev-local-ain-talk-approval-secret-do-not-use-in-prod')
      .update(`ain-talk-approve-v1:1:${expMs}`)
      .digest('hex');
    const forgedTelemetrySig = crypto
      .createHmac('sha256', 'telemetry_token_only_must_never_sign_approvals_123456')
      .update(`ain-talk-approve-v1:1:${expMs}`)
      .digest('hex');

    for (const sig of [forgedFallbackSig, forgedTelemetrySig]) {
      const getRes = await fetch(
        `${prodBaseUrl}/api/dev-hq/ain-talk/directives/1/approve?sig=${sig}&exp=${expMs}`
      );
      assert.equal(getRes.status, 403);
      assert.equal(getRes.headers.get('x-frame-options'), 'DENY');
      assert.equal(getRes.headers.get('referrer-policy'), 'no-referrer');
      assert.match(getRes.headers.get('content-security-policy') || '', /frame-ancestors 'none'/);

      const postRes = await fetch(`${prodBaseUrl}/api/dev-hq/ain-talk/directives/1/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sig, exp: String(expMs), approval_mode: 'auto_deploy' }),
      });
      assert.equal(postRes.status, 403);
      assert.equal(postRes.headers.get('x-frame-options'), 'DENY');
      assert.equal((await postRes.json()).code, 'APPROVAL_AUTH_REQUIRED');
    }
  });

  it('streams validated A2UI 1.0 cards over SSE, enforces CISA Tier-1 masking (H-1), CSRF (H-4), atomic single-dispatch idempotency (H-2/C5), and failed-dispatch retry', async () => {
    // 1) Chairman streams a directive in public room `all-hands` with approval email requested
    const streamRes = await fetch(`${baseUrl}/api/dev-hq/ain-talk/stream`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Chairman-Token': chairmanToken,
      },
      body: JSON.stringify({
        roomId: 'all-hands',
        body: '@Forge 옷장 검색 응답 캐시 최적화 진행해 주세요 (₩18,000 예산)',
        requestApprovalEmail: true,
        lang: 'ko',
      }),
    });
    assert.equal(streamRes.status, 200);
    assert.match(streamRes.headers.get('content-type') || '', /text\/event-stream/i);
    assert.equal(streamRes.headers.get('x-a2ui-catalog'), ATELIER_CATALOG_ID);

    const sseText = await streamRes.text();
    const frames = parseSseFrames(sseText);
    const a2uiFrames = frames.filter((f) => f.event === 'a2ui');
    const doneFrame = frames.find((f) => f.event === 'done');
    assert.ok(a2uiFrames.length >= 1, 'Expected at least 1 A2UI SSE event');
    assert.ok(doneFrame && doneFrame.data.ok === true);
    // [L-3] approvalUrl MUST NOT be exposed on /stream done frame
    assert.equal('approvalUrl' in doneFrame!.data, false);
    assertValidResolvedA2ui(a2uiFrames.map((f) => f.data));

    const doneMsg = doneFrame!.data.message as { id: number };
    const doneReply = doneFrame!.data.reply as { bodyKo: string; bodyEn: string };
    assert.ok(doneMsg.id > 0);
    assert.notEqual(doneReply.bodyKo, doneReply.bodyEn, 'Expected separated KO & EN replies');

    // 2) Send a private finance room message
    const finRes = await fetch(`${baseUrl}/api/dev-hq/ain-talk/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Chairman-Token': chairmanToken,
      },
      body: JSON.stringify({
        roomId: 'finance',
        body: 'USCPA 65% 마진 방어선 ₩6,053 확인',
        lang: 'ko',
      }),
    });
    assert.equal(finRes.status, 201);
    const finMsg = ((await finRes.json()) as { message: { id: number } }).message;
    assert.ok(finMsg.id > 0);

    // 3) Unauthenticated POST /approve MUST fail with 403 APPROVAL_AUTH_REQUIRED
    const unauthApprove = await fetch(`${baseUrl}/api/dev-hq/ain-talk/directives/${doneMsg.id}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ approval_mode: 'pr_only' }),
    });
    assert.equal(unauthApprove.status, 403);
    assert.equal((await unauthApprove.json()).code, 'APPROVAL_AUTH_REQUIRED');

    // 4) Cookie-authenticated CSRF checks (H-4, LOW-1): reject cross-site, scheme mismatch, absent origin, and non-JSON
    const badCsrfHeaderCases: Array<Record<string, string>> = [
      {
        'Content-Type': 'application/json',
        'x-test-cookie-chairman': '1',
        Origin: 'https://evil-attacker.example',
        'Sec-Fetch-Site': 'cross-site',
      },
      {
        'Content-Type': 'application/json',
        'x-test-cookie-chairman': '1',
        Origin: 'http://ainvtry.com',
      },
      {
        'Content-Type': 'application/json',
        'x-test-cookie-chairman': '1',
      },
      {
        'Content-Type': 'application/x-www-form-urlencoded',
        'x-test-cookie-chairman': '1',
        Origin: 'https://ainvtry.com',
      },
    ];
    for (const badHeaders of badCsrfHeaderCases) {
      const badCsrf = await fetch(`${baseUrl}/api/dev-hq/ain-talk/directives/${doneMsg.id}/approve`, {
        method: 'POST',
        headers: badHeaders,
        body:
          badHeaders['Content-Type'] === 'application/json'
            ? JSON.stringify({ approval_mode: 'pr_only' })
            : 'approval_mode=pr_only',
      });
      assert.equal(badCsrf.status, 403, `Expected 403 CSRF_CHECK_FAILED for ${JSON.stringify(badHeaders)}`);
      assert.equal((await badCsrf.json()).code, 'CSRF_CHECK_FAILED');
    }

    // MEDIUM-4: Authenticated POST /approve with non-integer directiveId returns 400 INVALID_DIRECTIVE_ID
    const nonIntApprove = await fetch(`${baseUrl}/api/dev-hq/ain-talk/directives/not-a-number/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Chairman-Token': chairmanToken },
      body: JSON.stringify({ approval_mode: 'pr_only' }),
    });
    assert.equal(nonIntApprove.status, 400);
    assert.equal((await nonIntApprove.json()).code, 'INVALID_DIRECTIVE_ID');

    // 5) Concurrent + sequential Tier-2 inline approvals dispatch GitHub Actions EXACTLY ONCE (H-2 / C5)
    // Also verify the note stays out of the public workflow inputs and reaches the runner through the agent inbox
    dispatchCalls = 0;
    lastDispatchBody = null;
    nextGithubDispatchStatus = 204;
    const [concA, concB] = await Promise.all([
      fetch(`${baseUrl}/api/dev-hq/ain-talk/directives/${doneMsg.id}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Chairman-Token': chairmanToken },
        body: JSON.stringify({ approval_mode: 'pr_only', chairman_note: '바로 $(id) `uname` "배포" ; rm' }),
      }),
      fetch(`${baseUrl}/api/dev-hq/ain-talk/directives/${doneMsg.id}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Chairman-Token': chairmanToken },
        body: JSON.stringify({ approval_mode: 'pr_only', chairman_note: '바로 $(id) `uname` "배포" ; rm' }),
      }),
    ]);
    assert.equal(concA.status, 200);
    assert.equal(concB.status, 200);
    const [bodyA, bodyB] = await Promise.all([concA.json(), concB.json()]);
    assert.equal(dispatchCalls, 1, 'Concurrent approvals must dispatch GitHub workflow exactly once');
    assert.equal(
      [Boolean(bodyA.alreadyApproved), Boolean(bodyB.alreadyApproved)].filter(Boolean).length,
      1,
      'Exactly one of two concurrent approvals should report alreadyApproved: true'
    );
    const dispatchSnapshot = lastDispatchBody as { inputs?: Record<string, unknown> } | null;
    assert.deepEqual(dispatchSnapshot?.inputs, { directive_id: String(doneMsg.id), approval_mode: 'pr_only' });
    const inboxUrl = `${baseUrl}/api/dev-hq/ain-talk/agent-inbox?status=all`;
    assert.equal((await fetch(inboxUrl)).status, 403);
    const inbox = (await (await fetch(inboxUrl, { headers: { 'X-Chairman-Token': chairmanToken } })).json()) as {
      directives: { id: number; chairmanNote: string }[];
    };
    // One directive by number, so a directive past the oldest 100 is still found.
    const one = (await (await fetch(`${inboxUrl}&id=${doneMsg.id}`, { headers: { 'X-Chairman-Token': chairmanToken } })).json()) as typeof inbox;
    assert.deepEqual(one.directives.map((d) => d.id), [doneMsg.id]);
    const storedNote = inbox.directives.find((d) => d.id === doneMsg.id)?.chairmanNote || '';
    assert.match(storedNote, /^바로 .*배포/);
    assert.equal(/[`$"\\;|&<>]/.test(storedNote), false, `Unsafe shell chars in chairmanNote: ${storedNote}`);

    // HIGH-2: Workflow YAML MUST NOT interpolate ${{ inputs.* }} directly inside bash run: script
    const workflowYaml = fs.readFileSync(
      path.resolve(import.meta.dirname, '..', '..', '.github', 'workflows', 'ain-talk-approved-dev-deploy.yml'),
      'utf8'
    );
    const runSection = workflowYaml.split('run: |')[1] || '';
    assert.equal(runSection.includes('${{ inputs.'), false, 'Workflow bash run block must not interpolate ${{ inputs.* }}');
    // Run inputs and step env values are public, so the workflow never reads a note from them.
    assert.equal(workflowYaml.includes('chairman_note'), false);

    const seqRepeat = await fetch(`${baseUrl}/api/dev-hq/ain-talk/directives/${doneMsg.id}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Chairman-Token': chairmanToken },
      body: JSON.stringify({ approval_mode: 'pr_only' }),
    });
    assert.equal(seqRepeat.status, 200);
    assert.equal((await seqRepeat.json()).alreadyApproved, true);
    assert.equal(dispatchCalls, 1, 'Sequential repeat approval must NOT re-dispatch workflow');

    // HIGH-1: agent-reply posted to a public room MUST persist as is_private=1 so commits/summaries never leak to Tier-1
    const agentReplyRes = await fetch(`${baseUrl}/api/dev-hq/ain-talk/agent-reply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chairmanToken}` },
      body: JSON.stringify({
        roomId: 'all-hands',
        outcome: 'completed',
        directiveMessageIds: [finMsg.id],
        bodyKo: '기밀 배포 요약 secret-deploy-marker-991',
        commitSha: 'deadbeef1234',
      }),
    });
    assert.equal(agentReplyRes.status, 201);
    const agentReplyJson = (await agentReplyRes.json()) as {
      outcome: string;
      evidenceSource: string;
      statusLabelKo: string;
      statusLabelEn: string;
    };
    assert.equal(agentReplyJson.outcome, 'completed');
    assert.equal(agentReplyJson.evidenceSource, 'self_reported');
    assert.equal(agentReplyJson.statusLabelKo, '자가 보고');
    assert.equal(agentReplyJson.statusLabelEn, 'Self-reported');

    // 6) Tier-1 unauthenticated GET MUST NOT see Chairman messages, verbatim directive echoes, recipientId=chairman, agent-reply summaries, private rooms, or ApprovalActionCard (HIGH-1)
    const tier1Res = await fetch(`${baseUrl}/api/dev-hq/ain-talk/messages`);
    assert.equal(tier1Res.status, 200);
    const tier1Data = (await tier1Res.json()) as {
      chairmanAuthenticated: boolean;
      messages: Array<{
        roomId: string;
        senderKind: string;
        recipientId: string | null;
        isPrivate: boolean;
        bodyKo: string;
        attachmentUrl?: string | null;
        a2uiMessages?: unknown[];
      }>;
    };
    const tier1Serialized = JSON.stringify(tier1Data);
    assert.equal(tier1Data.chairmanAuthenticated, false);
    assert.equal(tier1Data.messages.some((m) => m.roomId === 'finance'), false);
    assert.equal(tier1Data.messages.some((m) => m.senderKind === 'chairman'), false);
    assert.equal(tier1Data.messages.some((m) => m.recipientId === 'chairman'), false);
    assert.equal(tier1Data.messages.some((m) => m.isPrivate), false);
    assert.equal(tier1Data.messages.some((m) => Boolean(m.attachmentUrl)), false);
    assert.equal(tier1Serialized.includes('ApprovalActionCard'), false);
    assert.equal(tier1Serialized.includes('₩18,000'), false);
    assert.equal(tier1Serialized.includes('옷장 검색 응답 캐시 최적화'), false, 'Chairman directive text leaked via public-room employee reply');
    assert.equal(tier1Serialized.includes('secret-deploy-marker-991'), false, 'agent-reply leaked to Tier-1');
    assert.equal(tier1Serialized.includes(`#${doneMsg.id}`), false);

    // 7) Reloading as Tier-2 reflects hydrated `approved_dispatched` status on the persisted A2UI card
    const tier2Res = await fetch(`${baseUrl}/api/dev-hq/ain-talk/messages`, {
      headers: { 'X-Chairman-Token': chairmanToken },
    });
    const tier2Data = (await tier2Res.json()) as {
      chairmanAuthenticated: boolean;
      messages: Array<{
        roomId: string;
        a2uiMessages?: Array<{ createSurface?: { dataModel?: { approval?: { approvalStatus?: string } } } }>;
      }>;
    };
    assert.equal(tier2Data.chairmanAuthenticated, true);
    assert.ok(tier2Data.messages.some((m) => m.roomId === 'finance'));
    const approvedCardMsg = tier2Data.messages.find(
      (m) => m.a2uiMessages?.[0]?.createSurface?.dataModel?.approval?.approvalStatus === 'approved_dispatched'
    );
    assert.ok(approvedCardMsg, 'Expected persisted A2UI card to hydrate approved_dispatched status');

    // 8) Failed GitHub dispatch (502) marks status `failed` and allows clean retry via same-origin cookie JSON (H-2 / LOW-1)
    const retryDirectiveRes = await fetch(`${baseUrl}/api/dev-hq/ain-talk/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Chairman-Token': chairmanToken },
      body: JSON.stringify({ roomId: 'product', body: '@Forge 실패 재시도 검증 지시', lang: 'ko' }),
    });
    const retryDirectiveId = Number(((await retryDirectiveRes.json()) as { message: { id: number } }).message.id);
    nextGithubDispatchStatus = 502;
    const failedApprove = await fetch(`${baseUrl}/api/dev-hq/ain-talk/directives/${retryDirectiveId}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Chairman-Token': chairmanToken },
      body: JSON.stringify({ approval_mode: 'auto_deploy' }),
    });
    assert.equal(failedApprove.status, 200);
    const failedBody = await failedApprove.json();
    assert.equal(failedBody.workflowDispatched, false);
    assert.equal(failedBody.status, 'failed');
    assert.equal(failedBody.dispatchReason, 'HTTP_502');

    // Retrying after `failed` via same-origin cookie-auth JSON MUST succeed cleanly
    nextGithubDispatchStatus = 204;
    const retryApprove = await fetch(`${baseUrl}/api/dev-hq/ain-talk/directives/${retryDirectiveId}/approve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-cookie-chairman': '1',
        Origin: 'https://ainvtry.com',
      },
      body: JSON.stringify({ approval_mode: 'auto_deploy' }),
    });
    assert.equal(retryApprove.status, 200);
    const retryBody = await retryApprove.json();
    assert.equal(retryBody.workflowDispatched, true);
    assert.equal(retryBody.status, 'approved_dispatched');

    // 9) GET /approve HTML form + POST /approve application/x-www-form-urlencoded email-link flow (H-4)
    const formDirectiveRes = await fetch(`${baseUrl}/api/dev-hq/ain-talk/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Chairman-Token': chairmanToken },
      body: JSON.stringify({
        roomId: 'ceo-dm',
        body: '이메일 폼 승인 테스트',
        requestApprovalEmail: true,
        lang: 'ko',
      }),
    });
    assert.equal(formDirectiveRes.status, 201);
    const formDirectiveJson = (await formDirectiveRes.json()) as {
      approvalUrl?: string;
      message: { id: number };
    };
    assert.ok(formDirectiveJson.approvalUrl);
    const parsedLink = new URL(formDirectiveJson.approvalUrl);
    const formSig = parsedLink.searchParams.get('sig') || '';
    const formExp = parsedLink.searchParams.get('exp') || '';
    const getFormRes = await fetch(
      `${baseUrl}/api/dev-hq/ain-talk/directives/${formDirectiveJson.message.id}/approve?sig=${formSig}&exp=${formExp}`
    );
    assert.equal(getFormRes.status, 200);
    const formHtml = await getFormRes.text();
    assert.ok(formHtml.includes('<form method="POST"'));
    assert.equal(formHtml.includes('<script'), false);

    const postFormRes = await fetch(
      `${baseUrl}/api/dev-hq/ain-talk/directives/${formDirectiveJson.message.id}/approve`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'text/html' },
        body: new URLSearchParams({
          sig: formSig,
          exp: formExp,
          approval_mode: 'pr_only',
          chairman_note: '폼 승인 확인',
        }).toString(),
      }
    );
    assert.equal(postFormRes.status, 200);
    assert.match(await postFormRes.text(), /승인 처리 완료/);

    // 10) Attachment security (M-1 / LOW-4): drop SVG/HTML data URLs & derive MIME from validated data prefix
    const svgRejectRes = await fetch(`${baseUrl}/api/dev-hq/ain-talk/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Chairman-Token': chairmanToken },
      body: JSON.stringify({
        roomId: 'design',
        body: 'SVG 첨부 테스트',
        attachmentUrl: 'data:image/svg+xml;base64,PHN2Zz48c2NyaXB0PmFsZXJ0KDEpPC9zY3JpcHQ+PC9zdmc+',
        attachmentName: 'evil.svg',
        attachmentMime: 'image/svg+xml',
      }),
    });
    assert.equal(svgRejectRes.status, 201);
    assert.equal(((await svgRejectRes.json()) as { message: { attachmentUrl: string | null } }).message.attachmentUrl, null);

    const pngMimeRes = await fetch(`${baseUrl}/api/dev-hq/ain-talk/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Chairman-Token': chairmanToken },
      body: JSON.stringify({
        roomId: 'design',
        body: 'PNG MIME 검증',
        attachmentUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==',
        attachmentName: 'ok.png',
        attachmentMime: 'text/html',
      }),
    });
    assert.equal(pngMimeRes.status, 201);
    const pngJson = (await pngMimeRes.json()) as { message: { attachmentMime: string | null } };
    assert.equal(pngJson.message.attachmentMime, 'image/png');

    // 11) L-3: NODE_ENV=production POST /messages omits approvalUrl from JSON response
    const prodMsgRes = await fetch(`${prodBaseUrl}/api/dev-hq/ain-talk/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-prod-chair': '1' },
      body: JSON.stringify({ roomId: 'ceo-dm', body: '프로덕션 URL 비노출 테스트', requestApprovalEmail: true }),
    });
    assert.equal(prodMsgRes.status, 201);
    const prodMsgJson = (await prodMsgRes.json()) as Record<string, unknown>;
    assert.equal('approvalUrl' in prodMsgJson, false);

    // 12) MEDIUM-4: Repeated failed HMAC probes trigger 429 lockout on GET /approve
    let saw429 = false;
    for (let i = 0; i < 12; i += 1) {
      const probe = await fetch(
        `${prodBaseUrl}/api/dev-hq/ain-talk/directives/1/approve?sig=bad${i}&exp=${Date.now() + 60000}`
      );
      if (probe.status === 429) {
        saw429 = true;
        break;
      }
    }
    assert.equal(saw429, true, 'Expected 429 lockout after repeated failed HMAC attempts');
  });

  it('omits message.attachmentUrl from SSE done events while persisting allowed attachments and capping oversized ones', async () => {
    const largeApp = express();
    largeApp.use(express.json({ limit: '2mb' }));
    const largeRouter = express.Router();
    registerDevHqRoutes(largeRouter, {
      db: dbMod.default,
      env: {
        NODE_ENV: 'test',
        CHAIRMAN_EMAIL: 'raymond@ainvtry.com',
        DEV_HQ_CHAIRMAN_TOKEN: chairmanToken,
        DEV_HQ_APPROVAL_SIGNING_SECRET: signingSecret,
      },
      resolveOptionalSessionUser: async () => null,
      fetchImpl: (async () => ({ ok: true, status: 204, json: async () => ({}) }) as Response) as typeof fetch,
    });
    largeApp.use('/api', largeRouter);
    const largeServer = http.createServer(largeApp);
    await new Promise<void>((resolve) => largeServer.listen(0, '127.0.0.1', () => resolve()));
    try {
      const addr = largeServer.address();
      const largeBaseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
      const largePng = `data:image/png;base64,${Buffer.alloc(225_000).toString('base64')}`;
      assert.ok(largePng.length > 256 * 1024 && largePng.length <= AIN_TALK_MAX_ATTACHMENT_DATA_URL_CHARS);

      const streamRes = await fetch(`${largeBaseUrl}/api/dev-hq/ain-talk/stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Chairman-Token': chairmanToken },
        body: JSON.stringify({
          roomId: 'design',
          body: '대용량 이미지 첨부 스트림 확인',
          attachmentUrl: largePng,
          attachmentName: 'large-mockup.png',
          attachmentMime: 'image/png',
          lang: 'ko',
        }),
      });
      assert.equal(streamRes.status, 200);
      const frames = parseSseFrames(await streamRes.text());
      const doneFrame = frames.find((f) => f.event === 'done');
      assert.ok(doneFrame && doneFrame.data.ok === true);
      const doneMsg = doneFrame.data.message as {
        id: number;
        attachmentUrl?: unknown;
        attachmentName?: string | null;
        attachmentMime?: string | null;
      };
      assert.equal('attachmentUrl' in doneMsg, false);
      assert.equal(doneMsg.attachmentName, 'large-mockup.png');
      assert.equal(doneMsg.attachmentMime, 'image/png');

      const listRes = await fetch(`${largeBaseUrl}/api/dev-hq/ain-talk/messages?roomId=design`, {
        headers: { 'X-Chairman-Token': chairmanToken },
      });
      assert.equal(listRes.status, 200);
      const listJson = (await listRes.json()) as {
        messages: Array<{ id: number; attachmentUrl: string | null }>;
      };
      const persisted = listJson.messages.find((m) => m.id === doneMsg.id);
      assert.ok(persisted);
      assert.equal(persisted.attachmentUrl, largePng);

      const oversizedPng = `data:image/png;base64,${'A'.repeat(AIN_TALK_MAX_ATTACHMENT_DATA_URL_CHARS)}`;
      const overRes = await fetch(`${largeBaseUrl}/api/dev-hq/ain-talk/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Chairman-Token': chairmanToken },
        body: JSON.stringify({
          roomId: 'design',
          body: '제한 초과 첨부',
          attachmentUrl: oversizedPng,
          attachmentName: 'too-big.png',
          attachmentMime: 'image/png',
        }),
      });
      assert.equal(overRes.status, 201);
      const overJson = (await overRes.json()) as { message: { attachmentUrl: string | null } };
      assert.equal(overJson.message.attachmentUrl, null);
    } finally {
      await new Promise<void>((resolve) => largeServer.close(() => resolve()));
    }
  });
});

describe('[UPM-OPS-04] Wave 2 Admin CBT A2UI Triage & Analytics Diagnostic Brief API', () => {
  let server: http.Server;
  let baseUrl = '';
  let sampleReportId = 0;
  let regularMemberToken = '';
  const batchToken = process.env.CBT_BATCH_API_TOKEN!;

  before(async () => {
    await dbMod.initDb();
    await ensureCbtFeedbackTable(dbMod.default);
    const created = await createFeedbackReport(dbMod.default, null, {
      category: 'bug',
      severity: 'high',
      message: '옷 등록 썸네일 로딩이 4초 이상 지연됩니다.',
      route: '/app',
      viewport: '390x844',
    });
    assert.ok(created.ok && 'report' in created && created.report);
    sampleReportId = Number(created.report.id);

    const apiApp = express();
    apiApp.use(express.json());
    apiApp.use('/api', createApiRouter());
    server = http.createServer(apiApp);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;

    // Register a real non-admin regular member for 403 RBAC verification (C5)
    const memberEmail = `wave2_member_${Date.now()}@example.com`;
    const otpRes = await fetch(`${baseUrl}/api/auth/send-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: memberEmail, lang: 'ko' }),
    });
    const otpBody = (await otpRes.json()) as { devOtpCode?: string };
    assert.ok(otpBody.devOtpCode);
    await fetch(`${baseUrl}/api/auth/verify-email-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: memberEmail, code: otpBody.devOtpCode }),
    });
    const regRes = await fetch(`${baseUrl}/api/auth/register-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: memberEmail,
        code: otpBody.devOtpCode,
        password: 'MemberPass123!',
        displayName: '일반 테스터',
        gender: 'female',
      }),
    });
    assert.equal(regRes.status, 201);
    regularMemberToken = String(((await regRes.json()) as { token?: string }).token || '');
    assert.ok(regularMemberToken.length > 10);
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('enforces 401 unauthenticated and 403 non-admin member RBAC on CBT A2UI triage & analytics (C5)', async () => {
    const unauthTriage = await fetch(`${baseUrl}/api/admin/cbt-feedback/a2ui-triage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reportId: sampleReportId }),
    });
    assert.equal(unauthTriage.status, 401);

    const unauthAnalytics = await fetch(`${baseUrl}/api/admin/cbt-analytics`);
    assert.equal(unauthAnalytics.status, 401);

    const memberTriage = await fetch(`${baseUrl}/api/admin/cbt-feedback/a2ui-triage`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${regularMemberToken}`,
      },
      body: JSON.stringify({ reportId: sampleReportId }),
    });
    assert.equal(memberTriage.status, 403);

    const memberAnalytics = await fetch(`${baseUrl}/api/admin/cbt-analytics`, {
      headers: { Authorization: `Bearer ${regularMemberToken}` },
    });
    assert.equal(memberAnalytics.status, 403);
  });

  it('returns 400/404 for invalid or missing reportId, and returns validated resolved A2UI 1.0 cards for authorized admin', async () => {
    const badRes = await fetch(`${baseUrl}/api/admin/cbt-feedback/a2ui-triage`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${batchToken}`,
      },
      body: JSON.stringify({ reportId: 0 }),
    });
    assert.equal(badRes.status, 400);

    const missingRes = await fetch(`${baseUrl}/api/admin/cbt-feedback/a2ui-triage`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${batchToken}`,
      },
      body: JSON.stringify({ reportId: 999999 }),
    });
    assert.equal(missingRes.status, 404);

    const okRes = await fetch(`${baseUrl}/api/admin/cbt-feedback/a2ui-triage`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${batchToken}`,
      },
      body: JSON.stringify({ reportId: sampleReportId, lang: 'ko' }),
    });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.headers.get('x-a2ui-catalog'), ATELIER_CATALOG_ID);
    const triageData = (await okRes.json()) as {
      ok: boolean;
      reportId: number;
      a2uiMessages: unknown[];
    };
    assert.equal(triageData.ok, true);
    assert.equal(triageData.reportId, sampleReportId);
    assertValidResolvedA2ui(triageData.a2uiMessages);

    const analyticsRes = await fetch(`${baseUrl}/api/admin/cbt-analytics`, {
      headers: { Authorization: `Bearer ${batchToken}` },
    });
    assert.equal(analyticsRes.status, 200);
    const analyticsData = (await analyticsRes.json()) as {
      ok: boolean;
      pendingApprovalCount: number;
      a2uiDiagnosticBrief: { ko: unknown[]; en: unknown[] };
    };
    assert.equal(analyticsData.ok, true);
    assert.ok(analyticsData.pendingApprovalCount >= 1);
    assertValidResolvedA2ui(analyticsData.a2uiDiagnosticBrief.ko);
    assertValidResolvedA2ui(analyticsData.a2uiDiagnosticBrief.en);
  });
});

// [UPM-OPS-04] [UPM-OPS-05] [UPM-OPS-06] Workers, transport, telemetry & ops A2UI surfaces
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import express from 'express';
import { FakeEventSource, assertValidA2ui, makeAinTalkActionEvent, makeCbtActionEvent, makeCleanPublicSurface, makeFakeWindow, makeValidMergeInput, tick, withEnv, withMockFetch, withTempDir } from '../helpers/devHqTestHelpers.ts';
import * as agentPulse from '../../scripts/agent-pulse.mjs';
import {
  SENSITIVE_CHILD_ENV_KEYS,
  buildDirectCliInvocation,
  buildStrippedCliEnv,
  buildTriQuotaCliArgs,
  clearCrashReport,
  computeSha256,
  formatTokenFingerprint,
  hasBinaryNumstat,
  parseAroAuditVerdict,
  parseNullSeparatedPaths,
  readPendingCrashReport,
  sanitizeVmSessionLine,
  selectExecutableEngine,
  startJobTelemetry,
  writeCrashReportAtomic,
} from '../../scripts/dev-hq-exec-worker-lib.mjs';
import {
  buildAinTalkA2uiMessages,
  buildCbtAnalyticsDiagnosticA2uiMessages,
  buildCbtFeedbackTriageA2uiMessages,
  sanitizeAinTalkA2uiForTier,
  scrubTier1PublicText,
} from '../../server/a2uiOpsBuilder.js';
import { appendReturningIdIfNeeded, createDatabaseAdapter } from '../../server/dbAdapter.js';
import { registerDevHqRoutes } from '../../server/devHqRouter.js';
import { buildCommandAckFromJob, planCommandDispatch } from '../../server/officeCommandDispatch.js';
import { executeApprovedAction, isPrivilegedExecutionAllowed, resolveExecutorTenantAllowlist } from '../../server/officePlatformExecutor.js';
import { createOfficePlatformRouter } from '../../server/officePlatformRouter.js';
import {
  DEFAULT_AGENT_BRAIN_PROFILES,
  isSubscriptionOAuthModel,
  resolveCloudGeminiModel,
} from '../../server/officeAgentBrainService.js';
import {
  classifyAinTalkIntent,
  createOfficeWorkerCoordinator,
  evaluateAutoMergePolicy,
  isSensitiveAutoMergePath,
  sanitizeWorkerHeartbeatPayload,
} from '../../server/officeWorkerCoordinator.js';
import { ensureScaleGuardTables } from '../../server/rateLimitStore.js';
import { readSafeProjectFilePreview } from '../../server/realProjectTelemetryService.js';
import { ATELIER_CATALOG_ID, canInvokeAtelierFunction, validateA2uiMessage } from '../../src/a2ui/index.ts';
import { buildClientCbtApprovalA2uiMessages, dispatchCbtA2uiAction } from '../../src/components/admin/AdminCbtA2uiBridge.ts';
import { dispatchAinTalkA2uiAction, streamAinTalkMessage } from '../../src/dev-hq/ainTalkA2uiActions.ts';
import { buildSeedRoomA2uiMessages } from '../../src/dev-hq/ainTalkTypes.ts';
import { describeCommandStatus } from '../../src/dev-hq/exec-slice/commandDispatchStatus.ts';
import { openOfficeEventStream } from '../../src/dev-hq/exec-slice/officeEventStream.ts';
import { OFFICE_READ_TOKEN_STORAGE_KEY, officeReadHeaders, readOfficeReadToken } from '../../src/dev-hq/exec-slice/officeReadToken.ts';
import { createDefaultInvtryOfficePack } from '../../src/office-platform/defaultInvtryPack.ts';
import { resolveCrewFrame } from '../../src/dev-hq/exec-slice/execCrewSprites.ts';
import {
  applyBrainDecisionToAgent,
  createAgentFromBlueprint,
  stepExecutiveAutonomousLife,
  triggerHuddleAll,
  type MultiRoomNavGrids,
} from '../../src/dev-hq/exec-slice/execAutonomousLife.ts';
import { buildBoardroomWalkmaskGrid } from '../../src/dev-hq/exec-slice/boardroomSceneData.ts';
import { buildSuiteWalkmaskGrid } from '../../src/dev-hq/exec-slice/execSuiteSceneData.ts';

const PULSE_KEYS = ['DEV_HQ_AGENT_TELEMETRY_TOKEN', 'DEV_HQ_CHAIRMAN_TOKEN', 'OFFICE_PLATFORM_API_KEY', 'OFFICE_PLATFORM_HMAC_SECRET', 'OFFICE_PLATFORM_BASE_URL', 'OFFICE_PLATFORM_TENANT_ID', 'DEV_HQ_TELEMETRY_URL'];
const emitPulse = agentPulse.emitAgentPulse as unknown as (o: Record<string, unknown>) => Promise<{ ok: boolean; officePlatform?: { ok: boolean; status: number; reason: string } }>;
const parsePulseArgs = agentPulse.parsePulseArgs as (args: string[]) => { action: string; sessionId: string; detailEn: string; actorIds: string[] };

test('[UPM-OPS-05] enforces isolated CISA Tier-1 fail-closed sanitizer checks even when dataModel.tier === public_investor', () => {
  const tier2 = buildAinTalkA2uiMessages({ roomId: 'finance', responder: { id: 'dept-ceo-finance', name: 'Ledger', roleKo: '재무' }, directiveId: 408, rawBody: '마진', accessTier: 'chairman', approvalStatus: 'pending', isPrivate: true, lang: 'ko' });
  assertValidA2ui(tier2);
  assert.deepEqual(buildAinTalkA2uiMessages({ roomId: 'finance', directiveId: 408, rawBody: '₩18', accessTier: 'public_investor', isPrivate: true }), []);
  const tier1Public = buildAinTalkA2uiMessages({ roomId: 'all-hands', responder: { id: 'exec-ceo', name: 'Anchor', roleKo: 'CEO' }, directiveId: 408, rawBody: '배포 현황', accessTier: 'public_investor', isPrivate: false });
  assertValidA2ui(tier1Public);
  const publicJson = JSON.stringify(tier1Public);
  for (const hidden of ['ApprovalActionCard', 'ChoicePicker', '408', '₩']) {
    assert.equal(publicJson.includes(hidden), false, hidden);
  }
  assert.equal(buildSeedRoomA2uiMessages('finance', 'ko', false), undefined);
  assertValidA2ui(buildSeedRoomA2uiMessages('all-hands', 'ko', false) || []);
  assertValidA2ui(buildSeedRoomA2uiMessages('finance', 'ko', true) || []);
  assert.deepEqual(sanitizeAinTalkA2uiForTier(tier2, { authenticated: false, isPrivate: false, roomId: 'all-hands' }), []);
  assert.equal(sanitizeAinTalkA2uiForTier(tier2, { authenticated: true, isPrivate: true, roomId: 'finance', directiveStatus: 'approved_dispatched' })[0].createSurface.dataModel.approval.approvalStatus, 'approved_dispatched');
  const clean = makeCleanPublicSurface(ATELIER_CATALOG_ID);
  const opts = { authenticated: false, isPrivate: false, roomId: 'all-hands' };
  assert.equal(sanitizeAinTalkA2uiForTier([clean], opts).length, 1);
  for (const s of ['₩12,000', '9,900원', '50만원', '1.2억 원', '비용 3천원', '$10,000', 'USD 500', 'GEMINI_API_KEY leak', 'Bearer abcdef123456', ['ghp', '_1234567890abcdef'].join(''), ['sk_live', '_987654321'].join(''), '/home/u/secret.env', '지시 #408']) {
    const p = structuredClone(clean);
    p.createSurface.components[1].text = s;
    assert.deepEqual(sanitizeAinTalkA2uiForTier([p], opts), [], s);
  }
  for (const comp of ['ApprovalActionCard', 'ChoicePicker']) {
    const p = structuredClone(clean);
    p.createSurface.components.push({ id: 'bad', component: comp, text: 'ok' } as never);
    assert.deepEqual(sanitizeAinTalkA2uiForTier([p], opts), [], comp);
  }
  for (const key of ['directiveId', 'approval', 'approvalStatus', 'secretsReadiness', 'GEMINI_API_KEY', 'INTERNAL_TOKEN']) {
    const p = structuredClone(clean);
    (p.createSurface.dataModel as Record<string, unknown>)[key] = 'ok';
    assert.deepEqual(sanitizeAinTalkA2uiForTier([p], opts), [], key);
  }
  const deep = structuredClone(clean);
  let cur = deep.createSurface.dataModel as Record<string, unknown>;
  for (let i = 0; i < 10; i++) cur = (cur.n = {}) as Record<string, unknown>;
  assert.deepEqual(sanitizeAinTalkA2uiForTier([deep], opts), []);
  const ghpSample = ['ghp', '_abc12345'].join('');
  const apiKeySample = ['API', '_KEY=abcd'].join('');
  const scrubbed = scrubTier1PublicText(`지시 #408 마진 ₩18,000 / KRW 9,900 / 4,900원 / 50만원 / 1.2억 원 / $10,000 / USD 500 / ${ghpSample} / /home/app/key / ${apiKeySample}`);
  for (const leaked of ['408', '₩', 'KRW', '4,900원', '50만원', '1.2억 원', '$10,000', 'USD 500', ghpSample, '/home/app/key', 'API_KEY']) {
    assert.equal(scrubbed.includes(leaked), false, leaked);
  }
});

test('[UPM-OPS-04] builds deterministic AI Diagnostic Brief A2UI 1.0 surface and propagates CBT approve/reject errors (C3)', async () => {
  const brief = buildCbtAnalyticsDiagnosticA2uiMessages({ report: { kpis: { totalRegisteredUsers: 100, activeUsers7d: 58, d7RetentionPct: 42, avgWardrobeItems: 9.4 }, funnel: [{ key: 'signup', labelKo: '가입', labelEn: 'S', count: 100, pct: 100 }, { key: 'onboarding_complete', labelKo: '온보딩', labelEn: 'O', count: 80, pct: 80 }, { key: 'first_garment', labelKo: '첫 옷 등록', labelEn: 'F', count: 49, pct: 49 }] }, pendingApprovalCount: 2, lang: 'ko' });
  assertValidA2ui(brief);
  assert.equal(['첫 옷 등록 -31%p', '42%', '2건'].every((t) => JSON.stringify(brief).includes(t)), true);
  let mode: string | null = null;
  let rejected = false;
  await dispatchCbtA2uiAction(makeCbtActionEvent({ directiveId: '142', approvalMode: 'pr_only', decision: 'approve' }), { onApprove: async (m) => { mode = m; } });
  await dispatchCbtA2uiAction(makeCbtActionEvent({ directiveId: '142', decision: 'reject' }), { onReject: async () => { rejected = true; } });
  assert.deepEqual({ mode, rejected }, { mode: 'pr_only', rejected: true });
  await assert.rejects(() => dispatchCbtA2uiAction(makeCbtActionEvent({ directiveId: '142', approvalMode: 'auto_deploy', decision: 'approve' }), { onApprove: async () => { throw new Error('BACKEND_500'); } }), /BACKEND_500/);
  for (const [payload, act, err] of [[{ directiveId: '142', decision: 'cancel', approvalMode: 'pr_only' }, true, /UNSUPPORTED_DECISION/], [{ directiveId: '142', decision: 'approve', approvalMode: 'bad' }, true, /INVALID_APPROVAL_MODE/], [{ directiveId: '142', approvalTarget: 'ain_talk', decision: 'approve', approvalMode: 'pr_only' }, true, /INVALID_APPROVAL_TARGET/], [{ directiveId: '142', decision: 'approve', approvalMode: 'pr_only' }, false, /USER_ACTIVATION_REQUIRED/]] as const) {
    await assert.rejects(() => dispatchCbtA2uiAction(makeCbtActionEvent(payload, act), { onApprove: async () => {} }), err);
  }
  await assert.rejects(() => dispatchCbtA2uiAction(makeCbtActionEvent({ directiveId: '142', decision: 'approve', approvalMode: 'pr_only' }), {}), /HANDLER_MISSING/);
  const unsafeUrls = [
    'javascript:alert(1)',
    'https://evil.example/RaymandooMoon/Ainventory/actions/runs/1',
    'https://github.com/evil-org/other-repo/actions/runs/1',
    'https://user:pass@github.com/RaymandooMoon/Ainventory/actions/runs/1',
    'https://github.com:8443/RaymandooMoon/Ainventory/actions/runs/1',
  ];
  for (const badUrl of unsafeUrls) {
    const { plan, a2uiMessages } = buildCbtFeedbackTriageA2uiMessages({ report: { id: 142, category: 'bug', severity: 'high', message: 'lag', workflow_run_url: badUrl, triage_plan: { targetFiles: ['src/App.jsx', '../etc/passwd'], implementationSteps: ['s1'], riskLevel: 'low' } }, lang: 'ko' });
    const cli = buildClientCbtApprovalA2uiMessages({ id: 142, category: 'bug', severity: 'high', status: 'triaged', message: 'lag', created_at: new Date().toISOString(), workflow_run_url: badUrl }, 'ko')[0];
    const cliCard = cli && 'createSurface' in cli ? cli.createSurface.components?.find((c) => c.id === 'cbt_approval_card') : undefined;
    assert.deepEqual({ files: plan.targetFiles, srvUrl: a2uiMessages[0].createSurface.components[1].runUrl, cliUrl: cliCard?.runUrl, srvId: a2uiMessages[0].createSurface.surfaceId, cliId: cli && 'createSurface' in cli ? cli.createSurface.surfaceId : '' }, { files: ['src/App.jsx'], srvUrl: undefined, cliUrl: undefined, srvId: 'cbt_approval_142', cliId: 'cbt_approval_142' });
  }
  const cliEn = buildClientCbtApprovalA2uiMessages({ id: 142, category: 'bug', severity: 'high', status: 'triaged', message: 'lag', created_at: new Date().toISOString() }, 'en')[0];
  assert.equal(cliEn && 'createSurface' in cliEn ? cliEn.createSurface.surfaceId : '', 'cbt_approval_142');
  for (const id of ['__proto__', 'constructor', 'prototype']) {
    assert.equal(validateA2uiMessage({ version: '1.0', createSurface: { surfaceId: id, catalogId: ATELIER_CATALOG_ID, components: [] } }).ok, false);
    assert.equal(validateA2uiMessage({ version: '1.0', createSurface: { surfaceId: 'valid_surface', catalogId: ATELIER_CATALOG_ID, components: [{ id, component: 'Column', children: [] }] } }).ok, false);
  }
  for (const protoFn of ['__proto__', 'constructor', 'prototype', 'toString', 'valueOf']) {
    assert.equal(canInvokeAtelierFunction(protoFn, 'agent', false).code, 'CALLER_FORBIDDEN');
    assert.equal(validateA2uiMessage({ version: '1.0', callRendererFunction: { surfaceId: 'safe_surface', functionCallId: 'fn_1', callFunction: { '@call': protoFn } } }).error?.code, 'CALLER_FORBIDDEN');
  }
  const arrMsg = validateA2uiMessage({ version: '1.0', updateDataModel: { surfaceId: 'safe_surface', path: '/items', value: [JSON.parse('{"label":"ok","__proto__":{"polluted":true},"constructor":"bad"}')] } });
  assert.equal(arrMsg.ok, true);
  if (arrMsg.ok && arrMsg.message && 'updateDataModel' in arrMsg.message) {
    const first = (arrMsg.message.updateDataModel.value as Array<Record<string, unknown>>)[0];
    assert.equal(Object.prototype.hasOwnProperty.call(first, '__proto__'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(first, 'constructor'), false);
    assert.equal(first.label, 'ok');
  }
  const respMsg = validateA2uiMessage({ version: '1.0', agentFunctionResponse: { surfaceId: 'safe_surface', functionCallId: 'fn_2', result: JSON.parse('{"ok":true,"__proto__":{"p":1},"prototype":"x"}') } });
  assert.equal(respMsg.ok, true);
  if (respMsg.ok && respMsg.message && 'agentFunctionResponse' in respMsg.message) {
    const resObj = respMsg.message.agentFunctionResponse.result as Record<string, unknown>;
    assert.equal(Object.prototype.hasOwnProperty.call(resObj, '__proto__'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(resObj, 'prototype'), false);
    assert.equal(resObj.ok, true);
  }
  assert.equal(validateA2uiMessage({ version: '1.0', updateDataModel: { surfaceId: 's', path: '/approval/runUrl', value: 'javascript:alert(1)' } }).error?.code, 'UNSAFE_URL');
  const badCreateUrl = validateA2uiMessage({
    version: '1.0',
    createSurface: { surfaceId: 's', catalogId: ATELIER_CATALOG_ID, dataModel: { approval: { runUrl: 'javascript:alert(1)' } } },
  });
  assert.deepEqual({ ok: badCreateUrl.ok, code: badCreateUrl.error?.code }, { ok: false, code: 'UNSAFE_URL' });
  let loginRequested = 0;
  let refreshed = 0;
  const quickPrompts: string[] = [];
  const ainDeps = (auth: boolean) => ({
    locale: 'ko' as const,
    chairmanAuthenticated: auth,
    chairmanToken: auth ? 't' : '',
    onFocusActor: () => {},
    onRequestChairmanLogin: () => { loginRequested += 1; },
    onSendQuickPrompt: (prompt: string) => { quickPrompts.push(prompt); },
    onRefreshMessages: () => { refreshed += 1; },
    onNotify: () => {},
    onError: () => {},
  });
  await assert.rejects(() => dispatchAinTalkA2uiAction(makeAinTalkActionEvent({ directiveId: '408', approvalMode: 'auto_deploy', decision: 'approve' }, false), ainDeps(true)), /USER_ACTIVATION_REQUIRED/);
  await assert.rejects(() => dispatchAinTalkA2uiAction(makeAinTalkActionEvent({ directiveId: '408', approvalMode: 'auto_deploy', decision: 'approve' }), ainDeps(false)), /CHAIRMAN_AUTH_REQUIRED/);
  assert.equal(loginRequested, 1);
  for (const [payload, err] of [
    [{ directiveId: '408', approvalMode: 'auto_deploy', decision: 'reject' }, /UNSUPPORTED_DECISION/],
    [{ directiveId: '408', approvalMode: 'drop_table', decision: 'approve' }, /INVALID_APPROVAL_MODE/],
    [{ directiveId: '0', approvalMode: 'pr_only', decision: 'approve' }, /INVALID_DIRECTIVE_ID/],
    [{ directiveId: '408', approvalTarget: 'cbt_feedback', approvalMode: 'pr_only', decision: 'approve' }, /INVALID_APPROVAL_TARGET/],
  ] as const) {
    await assert.rejects(() => dispatchAinTalkA2uiAction(makeAinTalkActionEvent(payload), ainDeps(true)), err);
  }
  const refineEvent = { surfaceId: 'aintalk_test', sourceComponentId: 'followup', name: 'refineOutfit' as const, userActivated: true, payload: { prompt: '@Anchor 현황 보고' } };
  await dispatchAinTalkA2uiAction(refineEvent, ainDeps(false));
  assert.deepEqual({ loginRequested, quickPrompts }, { loginRequested: 2, quickPrompts: [] });
  await dispatchAinTalkA2uiAction(refineEvent, ainDeps(true));
  assert.deepEqual(quickPrompts, ['@Anchor 현황 보고']);
  await withMockFetch((async () => new Response(JSON.stringify({ ok: false, error: 'Server failure' }), { status: 500 })) as typeof fetch, async () => {
    await assert.rejects(() => dispatchAinTalkA2uiAction(makeAinTalkActionEvent({ directiveId: '408', approvalMode: 'pr_only', decision: 'approve' }), ainDeps(true)), /Server failure/);
  });
  await withMockFetch((async () => new Response(JSON.stringify({ ok: true, status: 'failed', dispatchReason: 'HTTP_502' }), { status: 200 })) as typeof fetch, async () => {
    await assert.rejects(() => dispatchAinTalkA2uiAction(makeAinTalkActionEvent({ directiveId: '408', approvalMode: 'auto_deploy', decision: 'approve' }), ainDeps(true)), /HTTP_502/);
  });
  assert.equal(refreshed, 1);
  await withMockFetch((async () => new Response(JSON.stringify({ ok: true, status: 'approved_pending_token', workflowDispatched: false }), { status: 200 })) as typeof fetch, async () => {
    const out = await dispatchAinTalkA2uiAction(makeAinTalkActionEvent({ directiveId: '408', approvalMode: 'auto_deploy', decision: 'approve' }), ainDeps(true));
    assert.deepEqual(out, { approvalStatus: 'approved_pending_token' });
  });
  const enc = new TextEncoder();
  const validSurface = buildAinTalkA2uiMessages({ roomId: 'all-hands', directiveId: 91, rawBody: '배포 현황 점검', accessTier: 'chairman', lang: 'ko' })[0];
  const a2uiSeen: unknown[] = [];
  const sseBody = `event: a2ui\r\ndata: {"version":"0.9","createSurface":{"surfaceId":"bad"}}\r\n\r\nevent: a2ui\r\ndata: ${JSON.stringify(validSurface)}\r\n\r\nevent: done\r\ndata: {"ok":true}\r\n\r\n`;
  await withMockFetch((async () => new Response(new ReadableStream<Uint8Array>({ start(c) { c.enqueue(enc.encode(sseBody)); c.close(); } }), { status: 200, headers: { 'content-type': 'text/event-stream' } })) as typeof fetch, async () => {
    const out = await streamAinTalkMessage({ roomId: 'all-hands', body: 'hi', requestApprovalEmail: false, lang: 'ko', chairmanToken: 't', onA2uiMessage: (m) => a2uiSeen.push(m) });
    assert.deepEqual({ ok: out.ok, frames: a2uiSeen.length }, { ok: true, frames: 1 });
  });
  let readerCancelled = false;
  await withMockFetch((async () => {
    let emitted = 0;
    const chunk = enc.encode(`event: text_delta\ndata: {"delta":"${'x'.repeat(60000)}"}\n\n`);
    return new Response(new ReadableStream<Uint8Array>({ pull(c) { if (++emitted > 20) c.close(); else c.enqueue(chunk); }, cancel() { readerCancelled = true; } }), { status: 200, headers: { 'content-type': 'text/event-stream' } });
  }) as typeof fetch, async () => {
    const out = await streamAinTalkMessage({ roomId: 'all-hands', body: 'overflow', requestApprovalEmail: false, lang: 'ko', chairmanToken: 't' });
    assert.equal(out.ok, false);
    assert.match(String(out.error || ''), /제한을 초과/);
    assert.equal(readerCancelled, true);
  });
  for (const [respFactory, check] of [
    [() => new Response(new ReadableStream<Uint8Array>({ start(c) { c.enqueue(enc.encode('event: error\ndata: {"ok":false,"error":"일시적인 오류"}\n\n')); c.close(); } }), { status: 200, headers: { 'content-type': 'text/event-stream' } }), /일시적인 오류/],
    [() => new Response(JSON.stringify({ ok: false, error: '권한이 없습니다.' }), { status: 403, headers: { 'content-type': 'application/json' } }), /권한이 없습니다\./],
    [() => new Response(new ReadableStream<Uint8Array>({ start(c) { c.enqueue(enc.encode('event: text_delta\ndata: {"delta":"partial"}\n\n')); c.close(); } }), { status: 200, headers: { 'content-type': 'text/event-stream' } }), /완료하지 못했습니다/],
  ] as const) {
    await withMockFetch((async () => respFactory()) as typeof fetch, async () => {
      const out = await streamAinTalkMessage({ roomId: 'all-hands', body: 'err', requestApprovalEmail: false, lang: 'ko', chairmanToken: 't' });
      assert.equal(out.ok, false);
      assert.match(String(out.error || ''), check);
    });
  }
  const urls: string[] = [];
  await withMockFetch((async (url: string | URL) => {
    urls.push(String(url));
    return new Response(JSON.stringify({ ok: urls.length > 1 }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch, async () => {
    const out = await streamAinTalkMessage({ roomId: 'all-hands', body: 'hi', requestApprovalEmail: false, lang: 'ko', chairmanToken: 't' });
    assert.deepEqual({ ok: out.ok, urls }, { ok: true, urls: ['/api/dev-hq/ain-talk/stream', '/api/dev-hq/ain-talk/messages'] });
  });
});

test('[UPM-OPS-06] SoD Auto-Merge Policy blocks sensitive paths, same-vendor audits, SHA mismatches, and failed checks', () => {
  const sha = computeSha256('diff --git a/src/site/copy.ts b/src/site/copy.ts\n+hi');
  const pathCases: Array<[string, boolean]> = [
    ['.github/workflows/ci.yml', true],
    ['.oxlintrc.json', true],
    ['package.json', true],
    ['server/api.js', true],
    ['server/officePlatformRouter.js', true],
    ['scripts/dev-hq-exec-worker.mjs', true],
    ['src/utils/oauthHelper.ts', true],
    ['docs/PRODUCTION_SECRETS_CHECKLIST.json', true],
    ['src/site/landingCopy.ts', false],
  ];
  for (const [f, sens] of pathCases) {
    assert.equal(isSensitiveAutoMergePath(f), sens, f);
  }
  for (const [over, allow, reasons] of [
    [{}, true, []], [{ changedFiles: ['server/api.js'] }, false, ['sensitive_paths_require_pr_approval']],
    [{ implementerVendor: 'google', auditorVendor: 'google' }, false, ['same_vendor_sod_violation']],
    [{ aroDiffSha256: 'bad' }, false, ['aro_diff_sha_mismatch']], [{ diffTruncated: true }, false, ['diff_truncated_requires_pr_approval']],
    [{ hasBinaryFiles: true }, false, ['binary_diff_requires_pr_approval']], [{ verifyPassed: false }, false, ['verify_failed']], [{ secretsPassed: false }, false, ['secrets_check_failed']],
  ] as const) assert.deepEqual({ ok: evaluateAutoMergePolicy(makeValidMergeInput(sha, over)).allowAutoMerge, r: evaluateAutoMergePolicy(makeValidMergeInput(sha, over)).reasons }, { ok: allow, r: [...reasons] });

  assert.deepEqual(evaluateAutoMergePolicy(makeValidMergeInput(sha, { changedFiles: ['server/api.js'] })).sensitiveFiles, ['server/api.js']);

  // C1 Regression: PostgreSQL INSERT rewrite must NOT append RETURNING id to worker tables
  const hbPgSql = appendReturningIdIfNeeded(
    'INSERT INTO office_platform_worker_heartbeats (tenant_id, heartbeat_json, updated_at_ms) VALUES ($1, $2, $3) ON CONFLICT(tenant_id) DO UPDATE SET heartbeat_json = excluded.heartbeat_json'
  );
  assert.equal(/RETURNING\s+id/i.test(hbPgSql), false, 'office_platform_worker_heartbeats has no id column');
  const jobPgSql = appendReturningIdIfNeeded(
    'INSERT INTO office_platform_worker_jobs (id, tenant_id) VALUES ($1, $2)'
  );
  assert.equal(/RETURNING\s+id/i.test(jobPgSql), false, 'office_platform_worker_jobs uses text id, not SERIAL');

  // C2 Regression: NUL-separated paths preserve leading chars so server/ paths never escape sensitive check
  const parsedPaths = parseNullSeparatedPaths('server/api.js\0src/site/landingCopy.ts\0node_modules/pkg/index.js\0');
  assert.deepEqual(parsedPaths, ['server/api.js', 'src/site/landingCopy.ts']);
  assert.equal(isSensitiveAutoMergePath(parsedPaths[0]), true);

  // C3 Regression: binary numstat detection blocks auto-merge even when ARO passed
  assert.equal(hasBinaryNumstat('-\t-\tpublic/assets/logo.png\n12\t2\tsrc/site/landingCopy.ts\n'), true);
  assert.equal(hasBinaryNumstat('12\t2\tsrc/site/landingCopy.ts\n'), false);
});

test('[UPM-OPS-06] Worker helper strips all sensitive env keys via strict allowlist, routes around RED Codex with SoD, and parses ARO JSON fail-closed', () => {
  const stitchKeyName = ['STITCH', 'LOCAL', 'API', 'KEY'].join('_');
  const dirtyEnv: Record<string, string> = {
    HOME: '/home/antigravity',
    PATH: '/usr/bin',
    LC_ALL: 'en_US.UTF-8',
    [stitchKeyName]: 'mock-stitch-fixture',
    // C4 Regression: unknown .env.local secrets not on old denylist must also be dropped by allowlist
    [['HQ', 'OAUTH', 'STATE', 'SECRET'].join('_')]: 'mock-fixture-val',
    [['VAPID', 'PRIVATE', 'KEY'].join('_')]: 'mock-fixture-val',
    [['GITHUB', 'WEBHOOK', 'SECRET'].join('_')]: 'mock-fixture-val',
  };
  for (const k of SENSITIVE_CHILD_ENV_KEYS) {
    dirtyEnv[k] = 'mock-fixture-val';
  }

  const strippedNoStitch = buildStrippedCliEnv(dirtyEnv, { allowStitch: false });
  for (const k of SENSITIVE_CHILD_ENV_KEYS) {
    assert.equal(strippedNoStitch[k], undefined, `Child env must strip ${k}`);
  }
  assert.equal(strippedNoStitch.STITCH_LOCAL_API_KEY, undefined);
  assert.equal(strippedNoStitch.HQ_OAUTH_STATE_SECRET, undefined);
  assert.equal(strippedNoStitch.VAPID_PRIVATE_KEY, undefined);
  assert.equal(strippedNoStitch.GITHUB_WEBHOOK_SECRET, undefined);
  assert.equal(strippedNoStitch.HOME, '/home/antigravity');
  assert.equal(strippedNoStitch.LC_ALL, 'en_US.UTF-8');
  assert.equal(strippedNoStitch.GH_CONFIG_DIR, '/nonexistent');
  assert.equal(strippedNoStitch.GIT_CONFIG_GLOBAL, '/dev/null');
  assert.equal(strippedNoStitch.GIT_TERMINAL_PROMPT, '0');

  const strippedWithStitch = buildStrippedCliEnv(dirtyEnv, { allowStitch: true });
  assert.equal(strippedWithStitch.STITCH_API_KEY, 'mock-stitch-fixture');
  assert.equal(strippedWithStitch.GITHUB_TOKEN, undefined);

  const states = {
    codex: { loggedIn: true, tier: 'RED' },
    opencode: { loggedIn: true, tier: 'GREEN' },
    claude: { loggedIn: true, tier: 'GREEN' },
  };
  const ctoPick = selectExecutableEngine('codex:gpt-6.3-astra', states, { mode: 'code' });
  assert.equal(ctoPick.engineId, 'opencode:gemini-4-carbon');
  assert.equal(ctoPick.fallbackUsed, true);
  assert.equal(ctoPick.fallbackReason, 'codex_quota_red');

  const aroPick = selectExecutableEngine('claude:sonnet', states, {
    mode: 'audit',
    preferDifferentFromVendor: ctoPick.vendor,
  });
  assert.equal(aroPick.engineId, 'claude:sonnet');
  assert.notEqual(aroPick.vendor, ctoPick.vendor);

  // Array argv safety (no shell expansion) and direct CLI fallback when tri-quota is absent
  const dangerousPrompt = 'hello $(rm -rf /) `whoami`';
  const args = buildTriQuotaCliArgs(ctoPick, { mode: 'chat', prompt: dangerousPrompt });
  assert.equal(args[args.length - 1], dangerousPrompt);
  const directOc = buildDirectCliInvocation(ctoPick, { mode: 'chat', prompt: dangerousPrompt });
  assert.equal(directOc.cmd, 'opencode');
  assert.equal(directOc.args[directOc.args.length - 1], dangerousPrompt);
  const directCl = buildDirectCliInvocation(aroPick, { mode: 'audit', prompt: dangerousPrompt });
  assert.equal(directCl.cmd, 'claude');
  assert.equal(directCl.args[directCl.args.length - 1], dangerousPrompt);

  // Fail-closed ARO JSON parsing
  const sha = computeSha256('sample-diff');
  const badJson = parseAroAuditVerdict('not json at all', sha);
  assert.equal(badJson.verdict, 'REQUEST_CHANGES');

  const badSha = parseAroAuditVerdict(
    JSON.stringify({ verdict: 'PASS', diffSha256: 'wrong', summaryKo: 'ok', findings: [] }),
    sha
  );
  assert.equal(badSha.verdict, 'REQUEST_CHANGES');

  const goodAudit = parseAroAuditVerdict(
    JSON.stringify({ verdict: 'PASS', diffSha256: sha, summaryKo: '문제 없음', findings: [] }),
    sha
  );
  assert.equal(goodAudit.verdict, 'PASS');
  assert.equal(goodAudit.diffSha256, sha);
});

test('[UPM-OPS-06] Subscription-OAuth defaults assign CEO=OpenCode, CTO=Codex, ARO=Claude, Prism=OpenCode+Stitch with safe Cloud Gemini fallback', () => {
  assert.equal(DEFAULT_AGENT_BRAIN_PROFILES['exec-ceo'].modelId, 'opencode:gemini-4-neon');
  assert.equal(DEFAULT_AGENT_BRAIN_PROFILES['exec-cto'].modelId, 'codex:gpt-6.3-astra');
  assert.equal(DEFAULT_AGENT_BRAIN_PROFILES['exec-aro'].modelId, 'claude:sonnet');
  assert.equal(DEFAULT_AGENT_BRAIN_PROFILES['dept-cto-stitch'].modelId, 'opencode:gemini-4-carbon');

  assert.equal(isSubscriptionOAuthModel('codex:gpt-6.3-astra'), true);
  assert.equal(isSubscriptionOAuthModel('claude:sonnet'), true);
  assert.equal(isSubscriptionOAuthModel('opencode:gemini-4-carbon'), true);
  assert.equal(isSubscriptionOAuthModel('gemini-4-hydrogen'), false);

  assert.equal(resolveCloudGeminiModel('codex:gpt-6.3-astra', 'exec-cto'), 'gemini-4-hydrogen');
  assert.equal(resolveCloudGeminiModel('claude:sonnet', 'exec-aro'), 'gemini-3.1-flash-lite');
  assert.equal(resolveCloudGeminiModel('gemini-2.5-flash', 'exec-ceo'), 'gemini-2.5-flash');
});

test('[UPM-OPS-06] AIN Talk intent classifier distinguishes chat, review, and dev/ship auto-merge commands', () => {
  const cases: ReadonlyArray<{
    text: string;
    kind: string;
    autoMergeRequested: boolean;
    cleanPrompt?: string;
  }> = [
    { text: '오늘 시크릿 현황 알려줘', kind: 'chat', autoMergeRequested: false },
    { text: '/review 최근 PR diff 확인해줘', kind: 'review', autoMergeRequested: false },
    {
      text: '/build 다크모드 배지 문구 수정',
      kind: 'dev',
      autoMergeRequested: false,
      cleanPrompt: '다크모드 배지 문구 수정',
    },
    { text: '/ship 버튼 오타 고쳐서 배포해줘', kind: 'dev', autoMergeRequested: true },
    { text: '프로필 카드 버그 고쳐서 푸시까지 해줘', kind: 'dev', autoMergeRequested: true },
  ];

  for (const row of cases) {
    const result = classifyAinTalkIntent(row.text);
    assert.equal(result.kind, row.kind, row.text);
    assert.equal(result.autoMergeRequested, row.autoMergeRequested, row.text);
    if (row.cleanPrompt !== undefined) {
      assert.equal(result.cleanPrompt, row.cleanPrompt, row.text);
    }
  }
});

test('[UPM-OPS-06] Grand Boardroom 4th staff Prism stays stationed in boardroom-suite and faces camera cleanly', () => {
  const pack = createDefaultInvtryOfficePack();
  const prismSpec = pack.agents[3];
  assert.equal(prismSpec.id, 'dept-cto-stitch');
  assert.equal(prismSpec.roomId, 'boardroom-suite');
  assert.equal(prismSpec.slotType, 'boardroom-seat');

  assert.equal(
    resolveCrewFrame('prism', { seated: true, walking: false, deskId: 'none', stride: 0, carrying: false, faceFront: true }),
    'prism-seated'
  );
  assert.equal(
    resolveCrewFrame('prism', { seated: true, walking: false, deskId: 'none', stride: 0, carrying: false, faceFront: false }),
    'prism-seated-back'
  );

  const grids: MultiRoomNavGrids = {
    'exec-suite': buildSuiteWalkmaskGrid(),
    'boardroom-suite': buildBoardroomWalkmaskGrid(),
  };
  const prism = createAgentFromBlueprint(
    {
      id: prismSpec.id,
      deskId: 'none',
      spriteKey: 'prism',
      name: prismSpec.name,
      nickname: prismSpec.nickname,
      roleBadge: prismSpec.roleBadge,
      slotType: 'boardroom-seat',
      roleKo: prismSpec.roleKo,
      roleEn: prismSpec.roleEn,
      laptopModelKo: prismSpec.laptopModelKo,
      hasDualMonitor: false,
      portraitSrc: prismSpec.portraitSrc,
      seatUV: prismSpec.seatUV,
      standUV: prismSpec.standUV,
      visitUV: prismSpec.visitUV,
      heightRatio: prismSpec.heightRatio,
      defaultStatusKo: prismSpec.defaultStatusKo,
    },
    3,
    () => 0.1
  );

  assert.equal(prism.roomId, 'boardroom-suite');
  assert.equal(prism.seatedInBoardroom, true);
  assert.equal(prism.projectArea, null);
  assert.equal(prism.statusSource, 'staged');

  prism.timer = 0.01;
  for (let i = 0; i < 60; i += 1) {
    stepExecutiveAutonomousLife(
      [prism],
      grids,
      0.05,
      { weather: 'clear', solarHour: 14, curtainsClosed: false, setCurtainsClosed: () => {}, pushLog: () => {} },
      () => 0.05
    );
  }
  assert.equal(prism.roomId, 'boardroom-suite');
  assert.equal(prism.seatedInBoardroom, true);

  applyBrainDecisionToAgent(prism, [prism], grids, { action: 'COFFEE', thought: '휴식' }, { pushLog: () => {} });
  assert.equal(prism.roomId, 'boardroom-suite');

  triggerHuddleAll([prism], grids, () => {});
  assert.equal(prism.roomId, 'boardroom-suite');
  assert.equal(prism.seatedInBoardroom, true);
});

test('[UPM-OPS-06] sanitizeVmSessionLine strips ANSI, drops noise, redacts credentials, and extracts safe repo paths', () => {
  for (const noise of ['', '  ⠋⠙  ', '---===---']) assert.equal(sanitizeVmSessionLine(noise), null);
  const esc = String.fromCharCode(0x1b);
  assert.deepEqual(sanitizeVmSessionLine(`${esc}[32mUpdating${esc}[0m src/dev-hq/exec-slice/LiveProjectMonitorDrawer.tsx (ok)`), { text: 'Updating src/dev-hq/exec-slice/LiveProjectMonitorDrawer.tsx (ok)', targetRef: 'src/dev-hq/exec-slice/LiveProjectMonitorDrawer.tsx' });
  assert.equal(sanitizeVmSessionLine('Inspecting src/../server/secret.env')?.targetRef, null);
  for (const raw of [`Auth ${['Bearer ', 'abc12345def'].join('')} ${['ghp', '_fakeFixture123456'].join('')}`, 'http://127.0.0.1/cb?code=4/0AExampleOAuthCode123456', 'https://alice:superpass123@example.com/r.git', `${['api', '_key='].join('')}fixture999`]) {
    const text = sanitizeVmSessionLine(raw)?.text ?? '';
    assert.ok(text.includes('[REDACTED]') && !/abc12345|fakeFixture|ExampleOAuthCode|superpass123|fixture999/.test(text), raw);
  }
  const longLine = sanitizeVmSessionLine(`Checking server/officePlatformRouter.js ${'a'.repeat(200)}`, 60);
  assert.ok(longLine);
  assert.equal(longLine.text.length, 60);
  assert.equal(longLine.targetRef, 'server/officePlatformRouter.js');
});

test('[UPM-OPS-06] job pulses renew one session with only safe activity metadata and stop on completion', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: 1000 });
  const job = { id: 'wjob_123', kind: 'dev', promptText: 'private request', roomId: 'private-room' };
  const pulses: string[][] = [];
  const progress = startJobTelemetry(job, (args: string[]) => {
    pulses.push(args);
  });
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  progress.track({ stdout, stderr }, 'audit');
  stdout.write('private');
  stdout.write(' request\r\nsecond line\n');
  stderr.end('Bearer hidden-value');
  await once(stderr, 'end');
  t.mock.timers.tick(45_000);
  await progress.complete();
  t.mock.timers.tick(45_000);
  const parsed = pulses.map(parsePulseArgs);
  assert.deepEqual(parsed.map((p) => p.action), ['START', 'HEARTBEAT', 'COMPLETE']);
  for (const args of pulses) {
    assert.ok(args.includes('--title-ko') && args.includes('--title-en'));
    assert.equal(parsePulseArgs(args).sessionId, job.id);
    assert.doesNotMatch(args.join(' '), /private|hidden-value|Bearer|second line/);
  }
  assert.match(parsed[1].detailEn, /45s.*3 lines.*audit stderr.*45s/);
  stdout.end();
});

test('[UPM-OPS-06] quiet jobs keep pulsing after a telemetry failure without exposing room details', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'] });
  const pulses: string[][] = [];
  const job = { id: 'wjob_quiet', agentId: 'exec-ceo', kind: 'chat', promptText: 'private' };
  const progress = startJobTelemetry(job, (args: string[]) => {
    pulses.push(args);
    if (pulses.length === 1) throw new Error('offline');
  });
  t.mock.timers.tick(90_000);
  await progress.complete();
  const parsed = pulses.map(parsePulseArgs);
  assert.deepEqual(parsed.map((p) => p.action), ['START', 'HEARTBEAT', 'HEARTBEAT', 'COMPLETE']);
  assert.match(parsed[2].detailEn, /90s elapsed.*Waiting for output/);
  assert.deepEqual(parsed[2].actorIds, [job.agentId]);
  assert.doesNotMatch(JSON.stringify(pulses), /private/);
});

test('[UPM-OPS-06] 0600 atomic crash-report handling', async () => {
  const sec = ['sk-proj-', 'CrashLeakSecret123456'].join('');
  await withTempDir('ainvtry-crash-', async (dir) => {
    const p = path.join(dir, 'crash.json');
    writeCrashReportAtomic(p, { reason: 'uncaught_exception', message: `boom token=${sec}`, activeJobId: 'j1', now: '2026-12-20T12:00:00Z' });
    assert.equal(fs.statSync(p).mode & 0o777, 0o600);
    const loaded = readPendingCrashReport(p);
    assert.ok(loaded && loaded.activeJobId === 'j1' && !loaded.message.includes(sec) && loaded.message.includes('[REDACTED]'));
    assert.equal(clearCrashReport(p), true);
    for (const bad of ['{bad', 'x'.repeat(5000)]) {
      fs.writeFileSync(p, bad, 'utf8');
      assert.equal(readPendingCrashReport(p), null);
    }
  });
});

test('[UPM-OPS-06] executeApprovedAction refuses foreign-tenant privileged actions before touching the network', async () => {
  assert.deepEqual([...resolveExecutorTenantAllowlist({})], ['invtry-hq']);
  assert.deepEqual(
    [...resolveExecutorTenantAllowlist({ OFFICE_PLATFORM_EXECUTOR_TENANTS: 'invtry-hq, staging ,' })],
    ['invtry-hq', 'staging']
  );

  for (const kind of ['github_merge', 'github_workflow', 'cbt_approve', 'GITHUB_MERGE']) {
    assert.equal(isPrivilegedExecutionAllowed('invtry-hq', kind, {}), true, `invtry-hq ${kind}`);
    assert.equal(isPrivilegedExecutionAllowed('acme-ai-studio', kind, {}), false, `acme-ai-studio ${kind}`);
  }
  assert.equal(isPrivilegedExecutionAllowed('acme-ai-studio', 'standard', {}), true);

  let fetched = false;
  const mockFetch = (async () => {
    fetched = true;
    return new Response('{}');
  }) as typeof fetch;
  for (const kind of ['github_merge', 'github_workflow', 'cbt_approve']) {
    const res = await executeApprovedAction({
      tenantId: 'acme-ai-studio',
      approval: { id: 'a1' },
      actionType: kind,
      payload: { repo: 'a/b', pullNumber: 1, workflowFile: 'ci.yml', feedbackId: '1' },
      env: { GITHUB_TOKEN: 'test-only' },
      fetchImpl: mockFetch,
    } as never);
    assert.deepEqual(
      { kind, ok: res.ok, code: res.code, fetched },
      { kind, ok: false, code: 'EXECUTION_TENANT_NOT_ALLOWED', fetched: false }
    );
  }
});

test('[UPM-OPS-06] ?token= is moved to sessionStorage and stripped from the address bar / token never enters a URL', async () => {
  const { win, store, replaced } = makeFakeWindow('?tenant=invtry-hq&token=abc123&view=1');
  assert.deepEqual({ tok: readOfficeReadToken(win), stored: store.get(OFFICE_READ_TOKEN_STORAGE_KEY), url: replaced, hdr: officeReadHeaders('abc123'), emptyHdr: officeReadHeaders('') }, { tok: 'abc123', stored: 'abc123', url: ['/dev?tenant=invtry-hq&view=1#office'], hdr: { 'x-office-read-token': 'abc123' }, emptyHdr: {} });
  win.location.search = '?tenant=invtry-hq&view=1';
  assert.deepEqual({ tok: readOfficeReadToken(win), replaces: replaced.length }, { tok: 'abc123', replaces: 1 });
  const bad = makeFakeWindow('?token=has%20space%0A');
  assert.deepEqual({ tok: readOfficeReadToken(bad.win), size: bad.store.size, url: bad.replaced, nil: readOfficeReadToken(null) }, { tok: '', size: 0, url: ['/dev#office'], nil: '' });
  FakeEventSource.all = [];
  const ticketCalls: Array<{ url: string; method: string; token: string }> = [];
  let n = 0;
  const es = openOfficeEventStream('/t/stream', { 'x-office-read-token': 'secret' }, { EventSourceImpl: FakeEventSource as never, retryMs: [1], fetchImpl: (async (url: string | URL, init?: RequestInit) => { const h = (init?.headers || {}) as Record<string, string>; ticketCalls.push({ url: String(url), method: String(init?.method), token: h['x-office-read-token'] || '' }); return new Response(JSON.stringify({ ticket: `tk${++n}` }), { status: 200 }); }) as typeof fetch });
  const seen: string[] = [];
  es.addEventListener('update', (msg) => seen.push(msg.data));
  await tick();
  assert.deepEqual(ticketCalls[0], { url: '/t/stream-ticket', method: 'POST', token: 'secret' });
  FakeEventSource.all[0].handlers.get('update')?.({ data: 'hi' });
  FakeEventSource.all[0].onerror?.();
  await tick();
  es.close();
  assert.deepEqual({ closed: FakeEventSource.all[0].closed, url: FakeEventSource.all[1].url, clean: FakeEventSource.all.every((s) => !s.url.includes('secret')), seen }, { closed: true, url: '/t/stream?ticket=tk2', clean: true, seen: ['hi'] });

  FakeEventSource.all = [];
  const open = openOfficeEventStream('/s/stream', {}, { EventSourceImpl: FakeEventSource as never, fetchImpl: (async () => assert.fail('no ticket needed')) as never });
  await tick();
  assert.equal(FakeEventSource.all[0].url, '/s/stream');
  open.close();

  FakeEventSource.all = [];
  let refusedCalls = 0;
  let refusedErrors = 0;
  const refused = openOfficeEventStream('/s/stream', { 'x-office-read-token': 'bad' }, { EventSourceImpl: FakeEventSource as never, retryMs: [1], fetchImpl: (async () => { refusedCalls += 1; return new Response('{}', { status: 401 }); }) as never });
  refused.onerror = () => { refusedErrors += 1; };
  await tick(30);
  refused.close();
  assert.deepEqual({ refusedCalls, refusedErrors, opened: FakeEventSource.all.length }, { refusedCalls: 1, refusedErrors: 1, opened: 0 });
});

test('[UPM-OPS-06] agent-pulse HMAC signing & realProjectTelemetry secret-file confinement', async () => {
  const cred = ['fake', 'office', 'cred'].join('-');
  await withEnv(PULSE_KEYS, async () => {
    process.env.DEV_HQ_AGENT_TELEMETRY_TOKEN = 'legacy-test';
    const legacyCalls: string[] = [];
    const skipped = await emitPulse({ sessionId: 's1', actorIds: ['cto'], fetchImpl: async (u: string) => { legacyCalls.push(u); return { ok: true, status: 200 }; } });
    assert.deepEqual({ reason: skipped.officePlatform?.reason, calls: legacyCalls.length }, { reason: 'NO_OFFICE_PLATFORM_CREDENTIAL', calls: 1 });
    process.env.OFFICE_PLATFORM_API_KEY = cred;
    process.env.OFFICE_PLATFORM_HMAC_SECRET = 'sec';
    let sig = '';
    let sentBody = '';
    await emitPulse({ sessionId: 's2', actorIds: ['cto'], fetchImpl: async (u: string, init: { headers: Record<string, string>; body: string }) => { if (u.includes('agent-tool')) { sig = init.headers['x-office-signature']; sentBody = init.body; } return { ok: true, status: 202 }; } });
    assert.equal(sig, `sha256=${crypto.createHmac('sha256', 'sec').update(sentBody).digest('hex')}`);
    const err401 = await emitPulse({ sessionId: 's3', actorIds: ['cto'], fetchImpl: async () => ({ ok: false, status: 401 }) });
    assert.ok(err401.officePlatform?.reason === 'HTTP_401' && !JSON.stringify(err401).includes(cred));
    assert.equal((await emitPulse({ sessionId: 's4', actorIds: ['cto'], fetchImpl: async () => { throw new Error('ECONNREFUSED'); } })).officePlatform?.reason, 'NETWORK_ERROR');
    const hang = (_u: string, init: { signal: AbortSignal }) => new Promise((_res, rej) => init.signal.addEventListener('abort', () => rej(new Error('aborted'))));
    assert.equal((await emitPulse({ sessionId: 's5', actorIds: ['cto'], fetchImpl: hang, officeTimeoutMs: 20 })).officePlatform?.reason, 'NETWORK_TIMEOUT');
  });
  for (const [rel, ok] of [['package.json', true], ['docs/PRODUCTION_SECRETS_CHECKLIST.json', true], ['../etc/passwd', false], ['.env', false], ['.env.production', false], ['server/.env.local', false], ['server/private.pem', false], ['node_modules/react/package.json', false]] as const) {
    assert.equal(readSafeProjectFilePreview(rel).ok, ok, rel);
  }
});

test('[UPM-OPS-06] token fingerprint redacts raw secrets and coordinator sanitizes lastCrash', async () => {
  assert.deepEqual({ present: formatTokenFingerprint('').present, label: formatTokenFingerprint('').label }, { present: false, label: 'missing' });
  const secret = ['wk_live', 'SuperSecretTokenValue987654321'].join('_');
  const fp = formatTokenFingerprint(secret);
  assert.equal(fp.present, true);
  assert.equal(fp.length, secret.length);
  assert.match(fp.sha256Prefix || '', /^[0-9a-f]{12}$/);
  assert.equal(fp.label.includes('wk_live') || fp.label.includes('SuperSecret'), false);
  const sanitized = sanitizeWorkerHeartbeatPayload({ workerId: 'w-1', hostLabel: 'devbox', lastCrash: { reason: 'unhandled_rejection', message: 'failed cleanly', activeJobId: 'job-99', at: '2026-12-20T12:00:00Z' } });
  const status = await createOfficeWorkerCoordinator().recordHeartbeat('invtry-hq', sanitized);
  assert.deepEqual(status.lastCrash, sanitized.lastCrash);
});

test('[UPM-OPS-06] command dispatch enforces tenant/operator permissions and never claims unclaimed execution', () => {
  const routed = planCommandDispatch({ agentId: 'dept-cto-stitch', note: '시안 확인해줘', workerAllowed: true, isOperator: true, assignedEngine: 'opencode:gemini-4-neon', isOAuthEngine: true, workerOnline: false });
  assert.deepEqual({ mode: routed.mode, reason: routed.reason, roomId: routed.roomId }, { mode: 'oauth-worker', reason: 'WORKER_OFFLINE_QUEUED', roomId: 'design' });
  assert.equal(planCommandDispatch({ agentId: 'exec-cto', note: 'x', workerAllowed: false, isOperator: true, assignedEngine: 'opencode:gemini-4-neon', isOAuthEngine: true }).reason, 'TENANT_NOT_ALLOWED_FOR_WORKER');
  assert.equal(planCommandDispatch({ agentId: 'exec-cto', note: 'x', workerAllowed: true, isOperator: false, assignedEngine: 'opencode:gemini-4-neon', isOAuthEngine: true }).reason, 'NOT_CHAIRMAN_SESSION');
  const pull = planCommandDispatch({ agentId: 'exec-cto', note: 'x', workerAllowed: true, isOperator: true, assignedEngine: 'gemini-4-hydrogen' });
  assert.deepEqual({ mode: pull.mode, reason: pull.reason }, { mode: 'mcp-pull', reason: 'ENGINE_NOT_SUBSCRIPTION_OAUTH' });
  const job = { agentId: 'dept-cto-stitch', assignedEngine: 'claude:sonnet', result: { headlineKo: '완료' } };
  assert.equal(buildCommandAckFromJob(job, 'claimed', { agentName: 'Prism' }).status, 'running');
  assert.deepEqual(buildCommandAckFromJob(job, 'completed'), { status: 'completed', ackResult: '완료' });
  assert.equal(buildCommandAckFromJob({ ...job, result: {} }, 'failed').status, 'failed');
  const cmdBase = { id: 'cmd_1', agentId: 'dept-cto-stitch', kind: 'message', note: 'x', createdAtIso: '' };
  assert.equal(describeCommandStatus({ ...cmdBase, status: 'pending', dispatchMode: 'mcp-pull' }).label, 'MCP 수령 대기 · 실행 안 됨');
  assert.equal(describeCommandStatus({ ...cmdBase, status: 'pending', dispatchMode: 'oauth-worker', workerOnlineAtDispatch: false }).label, '워커 오프라인 · 대기');
});

function dispatchInProcess<T>(router: express.Router, token: string, url: string, body?: object): Promise<T> {
  return new Promise((resolve, reject) => {
    const req = { method: body ? 'POST' : 'GET', url, headers: { 'x-agent-telemetry-token': token, 'x-office-api-key': token }, body };
    const res = {
      setHeader() {},
      status(code: number) {
        if (code >= 400) reject(new Error(`Request to ${url} failed with ${code}`));
        return this;
      },
      json: resolve,
    };
    router(req as unknown as express.Request, res as unknown as express.Response, reject);
  });
}

test('[UPM-OPS-06] HEARTBEAT does not duplicate start messages, reopen completed sessions, or append audit entries', async () => {
  const token = crypto.randomUUID();
  await withTempDir('dev-hq-heartbeat-', async (dir) => {
    const { db, closeAndFlush } = await createDatabaseAdapter({ dbPath: path.join(dir, 'test.db'), forceSqlJs: true });
    try {
      await ensureScaleGuardTables(db);
      const router = express.Router();
      registerDevHqRoutes(router, { db, env: { DEV_HQ_AGENT_TELEMETRY_TOKEN: token } });
      const pulse = (action: string, ttlSec = 30) => dispatchInProcess(router, token, '/dev-hq/agent-telemetry', { sessionId: 'heartbeat-test', action, ttlSec, actorIds: ['exec-cto'], titlePublicKo: '갱신 테스트', titlePublicEn: 'Renewal test', detailEn: action });
      const getSession = () => db.prepare('SELECT * FROM dev_hq_live_sessions WHERE session_id = ?').get('heartbeat-test');
      await pulse('START');
      const started = await getSession();
      await pulse('HEARTBEAT', 60);
      await pulse('HEARTBEAT', 90);
      const renewed = await getSession();
      assert.equal(renewed.status, 'ACTIVE');
      assert.ok(renewed.expires_at_ms > started.expires_at_ms);
      assert.equal((await db.prepare('SELECT body_ko FROM dev_hq_ain_talk_messages').all()).length, 1);
      await pulse('COMPLETE');
      await pulse('HEARTBEAT');
      assert.equal((await getSession()).status, 'COMPLETED');
    } finally {
      await closeAndFlush();
    }
  });
  const office = createOfficePlatformRouter({ apiKey: token, env: {} });
  const tenant = '/tenants/invtry-hq';
  const officeState = () => dispatchInProcess<{ events: unknown[]; audit: unknown[]; integrations: { antigravity: { summary: string } } }>(office, token, `${tenant}/state`);
  await dispatchInProcess(office, token, `${tenant}/adapters/agent-tool`, { source: 'antigravity', phase: 'START', title: 'START' });
  const before = await officeState();
  await dispatchInProcess(office, token, `${tenant}/adapters/agent-tool`, { source: 'antigravity', phase: 'HEARTBEAT', title: 'HEARTBEAT' });
  const after = await officeState();
  assert.equal(after.integrations.antigravity.summary, 'HEARTBEAT');
  assert.deepEqual(after.events, before.events);
  assert.deepEqual(after.audit, before.audit);
});

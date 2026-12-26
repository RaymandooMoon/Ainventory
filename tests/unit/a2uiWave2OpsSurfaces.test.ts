import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  ATELIER_CATALOG_ID,
  applyA2uiMessages,
  canInvokeAtelierFunction,
  createInitialA2uiStoreState,
  resolveA2uiValue,
  validateA2uiMessage,
} from '../../src/a2ui/index.ts';
import {
  buildAinTalkA2uiMessages,
  buildCbtAnalyticsDiagnosticA2uiMessages,
  buildCbtFeedbackTriageA2uiMessages,
  sanitizeAinTalkA2uiForTier,
  scrubTier1PublicText,
  splitBilingualExecutiveReply,
} from '../../server/a2uiOpsBuilder.js';
import { buildSeedRoomA2uiMessages } from '../../src/dev-hq/ainTalkTypes.ts';
import {
  dispatchAinTalkA2uiAction,
  streamAinTalkMessage,
} from '../../src/dev-hq/ainTalkA2uiActions.ts';
import {
  buildClientCbtApprovalA2uiMessages,
  dispatchCbtA2uiAction,
} from '../../src/components/admin/AdminCbtA2uiBridge.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

function isPathBinding(val: unknown): val is { '@path': string } {
  return Boolean(val && typeof val === 'object' && !Array.isArray(val) && '@path' in (val as Record<string, unknown>));
}

function assertAllValidA2ui(messages: unknown[]) {
  assert.ok(Array.isArray(messages) && messages.length > 0, 'Expected non-empty A2UI messages');
  for (const msg of messages) {
    const res = validateA2uiMessage(msg);
    assert.equal(res.ok, true, `A2UI validation failed: ${res.error?.code} — ${res.error?.message}`);
  }
  const store = applyA2uiMessages(createInitialA2uiStoreState(), messages as never);
  for (const surface of Object.values(store.surfaces)) {
    for (const node of Object.values(surface.componentsById)) {
      // Every @path binding on any component property must resolve to a non-undefined value
      for (const [propKey, propVal] of Object.entries(node)) {
        if (isPathBinding(propVal)) {
          const resolved = resolveA2uiValue(propVal, surface.dataModel);
          assert.notEqual(
            resolved,
            undefined,
            `Unresolved @path "${propVal['@path']}" on ${node.component}#${node.id}.${propKey}`
          );
        }
      }
      if (node.component === 'AtelierMetricStrip') {
        const resolved = resolveA2uiValue(node.metrics, surface.dataModel);
        assert.ok(
          Array.isArray(resolved) && resolved.length > 0,
          `AtelierMetricStrip "${node.id}" metrics failed to resolve via @path`
        );
      }
      if (node.component === 'ApprovalActionCard') {
        const title = resolveA2uiValue(node.title, surface.dataModel);
        const directiveId = resolveA2uiValue(node.directiveId, surface.dataModel);
        const approvalStatus = resolveA2uiValue(node.approvalStatus, surface.dataModel);
        assert.equal(typeof title, 'string', `ApprovalActionCard "${node.id}" title must resolve to string`);
        assert.ok(String(directiveId || '').length > 0, `ApprovalActionCard "${node.id}" directiveId must resolve`);
        assert.equal(typeof approvalStatus, 'string', `ApprovalActionCard "${node.id}" approvalStatus must resolve`);
      }
      if (node.component === 'ChecklistGroup') {
        const items = resolveA2uiValue(node.items, surface.dataModel);
        assert.ok(Array.isArray(items) && items.length > 0, `ChecklistGroup "${node.id}" items must resolve`);
      }
      if (node.component === 'ChoicePicker') {
        const options = resolveA2uiValue(node.options, surface.dataModel);
        assert.ok(Array.isArray(options) && options.length > 0, `ChoicePicker "${node.id}" options must resolve`);
      }
      if (node.component === 'Text') {
        const text = resolveA2uiValue(node.text, surface.dataModel);
        assert.ok(typeof text === 'string' && text.length > 0, `Text "${node.id}" text must resolve`);
      }
    }
  }
}

describe('[UPM-OPS-05] Wave 2 AIN Talk A2UI 1.0 Builders & CISA Tier-1 Masking', () => {
  it('separates KO and EN executive replies cleanly', () => {
    const parsed = splitBilingualExecutiveReply(
      'KO: 의장님 지시를 접수했습니다.\nEN: Received your directive, Chairman.',
      { fallbackKo: 'fallback ko', fallbackEn: 'fallback en' }
    );
    assert.equal(parsed.replyKo, '의장님 지시를 접수했습니다.');
    assert.equal(parsed.replyEn, 'Received your directive, Chairman.');

    const koOnly = splitBilingualExecutiveReply('바로 진행하겠습니다.', {
      fallbackKo: 'fallback ko',
      fallbackEn: 'Proceeding right away.',
    });
    assert.equal(koOnly.replyKo, '바로 진행하겠습니다.');
    assert.equal(koOnly.replyEn, 'Proceeding right away.');
  });

  it('builds valid Tier-2 Chairman ApprovalActionCard + Finance metrics and enforces strict Tier-1 masking', () => {
    const tier2Messages = buildAinTalkA2uiMessages({
      roomId: 'finance',
      responder: { id: 'dept-ceo-finance', name: 'Ledger', roleKo: '재무' },
      directiveId: 408,
      rawBody: '이번 달 USCPA 마진 방어선 점검해 주세요',
      accessTier: 'chairman',
      approvalStatus: 'pending',
      isPrivate: true,
      lang: 'ko',
    });
    assertAllValidA2ui(tier2Messages);
    const store = applyA2uiMessages(createInitialA2uiStoreState(), tier2Messages as never);
    const surface = Object.values(store.surfaces)[0];
    assert.ok(surface);
    const compTypes = Object.values(surface.componentsById).map((c) => c.component);
    assert.ok(compTypes.includes('AtelierMetricStrip'));
    assert.ok(compTypes.includes('ApprovalActionCard'));
    assert.ok(compTypes.includes('ChoicePicker'));
    assert.ok(compTypes.includes('Button'));

    // Tier-1 public callers MUST receive [] for private rooms
    const tier1Private = buildAinTalkA2uiMessages({
      roomId: 'finance',
      directiveId: 408,
      rawBody: '원가 ₩18 점검',
      accessTier: 'public_investor',
      isPrivate: true,
    });
    assert.deepEqual(tier1Private, []);

    // Tier-1 public rooms emit strictly non-sensitive aggregate metrics + actor focus ONLY
    const tier1Public = buildAinTalkA2uiMessages({
      roomId: 'all-hands',
      responder: { id: 'exec-ceo', name: 'Anchor', roleKo: 'CEO' },
      directiveId: 408,
      rawBody: '배포 현황',
      accessTier: 'public_investor',
      isPrivate: false,
    });
    assertAllValidA2ui(tier1Public);
    const serialized = JSON.stringify(tier1Public);
    assert.equal(serialized.includes('ApprovalActionCard'), false);
    assert.equal(serialized.includes('ChoicePicker'), false);
    assert.equal(serialized.includes('408'), false);
    assert.equal(serialized.includes('₩'), false);

    // Read-time sanitizer strips persisted Tier-2 ApprovalActionCard & raw KRW for unauthenticated readers
    const strippedForTier1 = sanitizeAinTalkA2uiForTier(tier2Messages, {
      authenticated: false,
      isPrivate: false,
      roomId: 'all-hands',
    });
    assert.deepEqual(strippedForTier1, []);

    // Authenticated Tier-2 dynamically hydrates latest directiveStatus
    const hydratedForTier2 = sanitizeAinTalkA2uiForTier(tier2Messages, {
      authenticated: true,
      isPrivate: true,
      roomId: 'finance',
      directiveStatus: 'approved_dispatched',
    });
    assert.equal(hydratedForTier2.length, 1);
    assert.equal(
      hydratedForTier2[0].createSurface.dataModel.approval.approvalStatus,
      'approved_dispatched'
    );
  });

  it('enforces isolated CISA Tier-1 fail-closed sanitizer checks even when dataModel.tier === public_investor', () => {
    const basePublicSurface = {
      version: '1.0',
      createSurface: {
        surfaceId: 'aintalk_public_probe',
        catalogId: ATELIER_CATALOG_ID,
        sendDataModel: false,
        components: [
          { id: 'root', component: 'Column', children: ['summary_txt'] },
          { id: 'summary_txt', component: 'Text', text: '공개 테스트 지표 정상' },
        ],
        dataModel: { tier: 'public_investor', roomId: 'all-hands' },
      },
    };
    // Baseline clean public_investor surface passes
    assert.equal(
      sanitizeAinTalkA2uiForTier([basePublicSurface], {
        authenticated: false,
        isPrivate: false,
        roomId: 'all-hands',
      }).length,
      1
    );

    // 1) Raw KRW / unit currency / USD / tokens / local paths / directive #IDs in component text MUST be dropped (MEDIUM-2)
    for (const sensitiveLiteral of [
      '단가 ₩12,000 확인',
      '월 구독 9,900원',
      '예산 50만원 검토',
      '매출 1.2억 원 목표',
      '비용 3천원',
      '인프라 $10,000',
      '환율 USD 500',
      'GEMINI_API_KEY leak',
      'Bearer abcdef123456',
      'ghp_1234567890abcdef',
      'sk_live_987654321',
      '/home/antigravity/secret.env',
      '지시 #408 반영',
    ]) {
      const poisoned = structuredClone(basePublicSurface);
      poisoned.createSurface.components[1].text = sensitiveLiteral;
      assert.deepEqual(
        sanitizeAinTalkA2uiForTier([poisoned], {
          authenticated: false,
          isPrivate: false,
          roomId: 'all-hands',
        }),
        [],
        `Expected sanitizer to drop sensitive component text: ${sensitiveLiteral}`
      );
    }

    // 2) ApprovalActionCard or ChoicePicker on public_investor surface MUST be dropped
    for (const forbiddenComp of ['ApprovalActionCard', 'ChoicePicker']) {
      const poisoned = structuredClone(basePublicSurface);
      poisoned.createSurface.components.push({
        id: 'forbidden_node',
        component: forbiddenComp,
        text: 'safe',
      });
      assert.deepEqual(
        sanitizeAinTalkA2uiForTier([poisoned], {
          authenticated: false,
          isPrivate: false,
          roomId: 'all-hands',
        }),
        [],
        `Expected sanitizer to drop forbidden component: ${forbiddenComp}`
      );
    }

    // 3) Forbidden Tier-1 keys AND sensitive key names (MEDIUM-2) MUST be dropped
    for (const key of ['directiveId', 'approval', 'approvalStatus', 'secretsReadiness', 'GEMINI_API_KEY', 'INTERNAL_TOKEN']) {
      const poisoned = structuredClone(basePublicSurface);
      (poisoned.createSurface.dataModel as Record<string, unknown>)[key] = 'ok';
      assert.deepEqual(
        sanitizeAinTalkA2uiForTier([poisoned], {
          authenticated: false,
          isPrivate: false,
          roomId: 'all-hands',
        }),
        [],
        `Expected sanitizer to drop forbidden key: ${key}`
      );
    }

    // 4) Excess nesting depth (> 8) MUST fail closed
    const deeplyNested = structuredClone(basePublicSurface);
    let cursor: Record<string, unknown> = deeplyNested.createSurface.dataModel as Record<string, unknown>;
    for (let i = 0; i < 10; i += 1) {
      cursor.nested = {};
      cursor = cursor.nested as Record<string, unknown>;
    }
    cursor.leaf = 'ok';
    assert.deepEqual(
      sanitizeAinTalkA2uiForTier([deeplyNested], {
        authenticated: false,
        isPrivate: false,
        roomId: 'all-hands',
      }),
      [],
      'Expected sanitizer to fail closed when nesting depth > 8'
    );

    // 5) Plain-text scrubber strips KRW/만원/억원/USD, tokens, paths, directive IDs, and secret names
    const scrubbed = scrubTier1PublicText(
      '지시 #408 마진 ₩18,000 / KRW 9,900 / 4,900원 / 50만원 / 1.2억 원 / $10,000 / USD 500 / ghp_abc12345 / /home/app/key / API_KEY=abcd'
    );
    for (const forbidden of ['408', '₩', 'KRW', '4,900원', '50만원', '1.2억 원', '$10,000', 'USD 500', 'ghp_abc12345', '/home/app/key', 'API_KEY']) {
      assert.equal(scrubbed.includes(forbidden), false, `Scrubber leaked: ${forbidden}`);
    }
  });

  it('builds valid CISA-gated seed A2UI messages and exercises all dispatchAinTalkA2uiAction branches', async () => {
    const publicSeed = buildSeedRoomA2uiMessages('all-hands', 'ko', false);
    assertAllValidA2ui(publicSeed || []);
    assert.equal(buildSeedRoomA2uiMessages('finance', 'ko', false), undefined);
    const chairFinanceSeed = buildSeedRoomA2uiMessages('finance', 'ko', true);
    assertAllValidA2ui(chairFinanceSeed || []);

    const errors: string[] = [];
    const notices: string[] = [];
    const focused: string[] = [];
    const quickPrompts: string[] = [];
    let loginRequested = 0;
    let refreshed = 0;

    const makeDeps = (authenticated: boolean) => ({
      locale: 'ko' as const,
      chairmanAuthenticated: authenticated,
      chairmanToken: authenticated ? 'test-chair-token-value-123456' : '',
      onFocusActor: (id: string) => {
        focused.push(id);
      },
      onRequestChairmanLogin: () => {
        loginRequested += 1;
      },
      onSendQuickPrompt: (prompt: string) => {
        quickPrompts.push(prompt);
      },
      onRefreshMessages: () => {
        refreshed += 1;
      },
      onNotify: (m: string) => {
        notices.push(m);
      },
      onError: (m: string) => {
        errors.push(m);
      },
    });

    // Unactivated approveDirective blocked
    await assert.rejects(
      () =>
        dispatchAinTalkA2uiAction(
          {
            surfaceId: 'aintalk_test',
            sourceComponentId: 'directive_approval',
            name: 'approveDirective',
            userActivated: false,
            payload: { directiveId: '408', approvalMode: 'auto_deploy', decision: 'approve' },
          },
          makeDeps(true)
        ),
      /USER_ACTIVATION_REQUIRED/
    );

    // Unauthenticated approveDirective prompts Chairman login and rejects
    await assert.rejects(
      () =>
        dispatchAinTalkA2uiAction(
          {
            surfaceId: 'aintalk_test',
            sourceComponentId: 'directive_approval',
            name: 'approveDirective',
            userActivated: true,
            payload: { directiveId: '408', approvalMode: 'auto_deploy', decision: 'approve' },
          },
          makeDeps(false)
        ),
      /CHAIRMAN_AUTH_REQUIRED/
    );
    assert.equal(loginRequested, 1);

    // Unsupported decision (`reject` or missing) rejected fail-closed (M-3)
    await assert.rejects(
      () =>
        dispatchAinTalkA2uiAction(
          {
            surfaceId: 'aintalk_test',
            sourceComponentId: 'directive_approval',
            name: 'approveDirective',
            userActivated: true,
            payload: { directiveId: '408', approvalMode: 'auto_deploy', decision: 'reject' },
          },
          makeDeps(true)
        ),
      /UNSUPPORTED_DECISION/
    );

    // Invalid approvalMode rejected fail-closed
    await assert.rejects(
      () =>
        dispatchAinTalkA2uiAction(
          {
            surfaceId: 'aintalk_test',
            sourceComponentId: 'directive_approval',
            name: 'approveDirective',
            userActivated: true,
            payload: { directiveId: '408', approvalMode: 'drop_table', decision: 'approve' },
          },
          makeDeps(true)
        ),
      /INVALID_APPROVAL_MODE/
    );

    // Invalid directiveId rejected fail-closed
    await assert.rejects(
      () =>
        dispatchAinTalkA2uiAction(
          {
            surfaceId: 'aintalk_test',
            sourceComponentId: 'directive_approval',
            name: 'approveDirective',
            userActivated: true,
            payload: { directiveId: '0', approvalMode: 'pr_only', decision: 'approve' },
          },
          makeDeps(true)
        ),
      /INVALID_DIRECTIVE_ID/
    );

    // focusDevHqActor works in Tier-1
    await dispatchAinTalkA2uiAction(
      {
        surfaceId: 'aintalk_test',
        sourceComponentId: 'focus_btn',
        name: 'focusDevHqActor',
        userActivated: true,
        payload: { actorId: 'exec-ceo' },
      },
      makeDeps(false)
    );
    assert.deepEqual(focused, ['exec-ceo']);

    // refineOutfit gates unauthenticated and sends quick prompt when authenticated
    await dispatchAinTalkA2uiAction(
      {
        surfaceId: 'aintalk_test',
        sourceComponentId: 'followup',
        name: 'refineOutfit',
        userActivated: true,
        payload: { prompt: '@Anchor 현황 보고' },
      },
      makeDeps(false)
    );
    assert.equal(loginRequested, 2);
    await dispatchAinTalkA2uiAction(
      {
        surfaceId: 'aintalk_test',
        sourceComponentId: 'followup',
        name: 'refineOutfit',
        userActivated: true,
        payload: { prompt: '@Anchor 현황 보고' },
      },
      makeDeps(true)
    );
    assert.deepEqual(quickPrompts, ['@Anchor 현황 보고']);

    // Successful Tier-2 approveDirective calls backend, notifies, and refreshes messages
    const origFetch = globalThis.fetch;
    let calledUrl = '';
    try {
      globalThis.fetch = (async (url: string | URL) => {
        calledUrl = String(url);
        return new Response(JSON.stringify({ ok: true, approvalMode: 'pr_only', workflowDispatched: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch;

      await dispatchAinTalkA2uiAction(
        {
          surfaceId: 'aintalk_test',
          sourceComponentId: 'directive_approval',
          name: 'approveDirective',
          userActivated: true,
          payload: { directiveId: '408', approvalMode: 'pr_only', decision: 'approve' },
        },
        makeDeps(true)
      );
      assert.equal(calledUrl, '/api/dev-hq/ain-talk/directives/408/approve');
      assert.equal(refreshed, 1);
      assert.ok(notices.some((n) => n.includes('#408')));

      // INVALID_APPROVAL_TARGET rejected fail-closed
      await assert.rejects(
        () =>
          dispatchAinTalkA2uiAction(
            {
              surfaceId: 'aintalk_test',
              sourceComponentId: 'directive_approval',
              name: 'approveDirective',
              userActivated: true,
              payload: {
                directiveId: '408',
                approvalTarget: 'cbt_feedback',
                approvalMode: 'pr_only',
                decision: 'approve',
              },
            },
            makeDeps(true)
          ),
        /INVALID_APPROVAL_TARGET/
      );

      // HTTP 500 rejects so A2uiSurfaceRenderer does not lock card
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ ok: false, error: 'Server failure' }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch;
      await assert.rejects(
        () =>
          dispatchAinTalkA2uiAction(
            {
              surfaceId: 'aintalk_test',
              sourceComponentId: 'directive_approval',
              name: 'approveDirective',
              userActivated: true,
              payload: { directiveId: '408', approvalMode: 'pr_only', decision: 'approve' },
            },
            makeDeps(true)
          ),
        /Server failure/
      );

      // QC Gap #2: HTTP 200 with status='failed' MUST refresh & reject so card stays retryable
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({ ok: true, status: 'failed', workflowDispatched: false, dispatchReason: 'HTTP_502' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )) as typeof fetch;
      await assert.rejects(
        () =>
          dispatchAinTalkA2uiAction(
            {
              surfaceId: 'aintalk_test',
              sourceComponentId: 'directive_approval',
              name: 'approveDirective',
              userActivated: true,
              payload: { directiveId: '408', approvalMode: 'auto_deploy', decision: 'approve' },
            },
            makeDeps(true)
          ),
        /HTTP_502/
      );
      assert.equal(refreshed, 2);

      // QC Gap #2: HTTP 200 with status='approved_pending_token' returns override instead of locking as dispatched
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({ ok: true, status: 'approved_pending_token', workflowDispatched: false }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )) as typeof fetch;
      const pendingTokenOutcome = await dispatchAinTalkA2uiAction(
        {
          surfaceId: 'aintalk_test',
          sourceComponentId: 'directive_approval',
          name: 'approveDirective',
          userActivated: true,
          payload: { directiveId: '408', approvalMode: 'auto_deploy', decision: 'approve' },
        },
        makeDeps(true)
      );
      assert.deepEqual(pendingTokenOutcome, { approvalStatus: 'approved_pending_token' });
    } finally {
      globalThis.fetch = origFetch;
    }
    assert.ok(errors.length >= 6);
  });

  it('parses split CRLF SSE chunks, ignores invalid A2UI frames, caps total stream size, handles HTTP/SSE errors, EOF, and non-SSE fallback', async () => {
    const origFetch = globalThis.fetch;
    const validSurface = buildAinTalkA2uiMessages({
      roomId: 'all-hands',
      directiveId: 91,
      rawBody: '배포 현황 점검',
      accessTier: 'chairman',
      lang: 'ko',
    })[0];

    try {
      // 1) Split CRLF SSE stream + invalid a2ui frame ignored
      const deltas: string[] = [];
      const a2uiReceived: unknown[] = [];
      const enc = new TextEncoder();
      const rawStreamPayload =
        `event: text_delta\r\ndata: {"delta":"안내 "}\r\n\r\n` +
        `event: text_delta\r\ndata: {"delta":"완료"}\r\n\r\n` +
        `event: a2ui\r\ndata: {"version":"0.9","createSurface":{"surfaceId":"bad"}}\r\n\r\n` +
        `event: a2ui\r\ndata: ${JSON.stringify(validSurface)}\r\n\r\n` +
        `event: done\r\ndata: {"ok":true,"approvalEmailSent":false}\r\n\r\n`;

      globalThis.fetch = (async () => {
        const half = Math.floor(rawStreamPayload.length / 2);
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(enc.encode(rawStreamPayload.slice(0, half)));
            controller.enqueue(enc.encode(rawStreamPayload.slice(half)));
            controller.close();
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
        });
      }) as typeof fetch;

      const okRes = await streamAinTalkMessage({
        roomId: 'all-hands',
        body: '점검',
        requestApprovalEmail: false,
        lang: 'ko',
        chairmanToken: 'tok',
        onTextDelta: (t) => deltas.push(t),
        onA2uiMessage: (m) => a2uiReceived.push(m),
      });
      assert.equal(okRes.ok, true);
      assert.equal(deltas[deltas.length - 1], '안내 완료');
      assert.equal(a2uiReceived.length, 1);

      // 2) Oversized total SSE stream (> 650,000-byte shared cap) aborts cleanly and cancels reader (M-5)
      let readerCancelled = false;
      globalThis.fetch = (async () => {
        let emitted = 0;
        const chunk = enc.encode(`event: text_delta\ndata: {"delta":"${'x'.repeat(60000)}"}\n\n`);
        const stream = new ReadableStream<Uint8Array>({
          pull(controller) {
            emitted += 1;
            if (emitted > 20) {
              controller.close();
              return;
            }
            controller.enqueue(chunk);
          },
          cancel() {
            readerCancelled = true;
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        });
      }) as typeof fetch;

      const overflowRes = await streamAinTalkMessage({
        roomId: 'all-hands',
        body: 'overflow',
        requestApprovalEmail: false,
        lang: 'ko',
        chairmanToken: 'tok',
      });
      assert.equal(overflowRes.ok, false);
      assert.match(String(overflowRes.error || ''), /제한을 초과/);
      assert.equal(readerCancelled, true);

      // 2b) Stream payload between old 256 KB buffer cap and shared 650,000-byte cap succeeds
      const midPayload = `event: text_delta\ndata: {"delta":"${'a'.repeat(300_000)}"}\n\nevent: done\ndata: {"ok":true,"approvalEmailSent":false}\n\n`;
      globalThis.fetch = (async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(enc.encode(midPayload));
              controller.close();
            },
          }),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
        )) as typeof fetch;
      const midRes = await streamAinTalkMessage({
        roomId: 'all-hands',
        body: 'mid-size',
        requestApprovalEmail: false,
        lang: 'ko',
        chairmanToken: 'tok',
      });
      assert.equal(midRes.ok, true);

      // 3) SSE `error` frame propagates sanitized error
      globalThis.fetch = (async () => {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(
              enc.encode(`event: error\ndata: {"ok":false,"error":"일시적인 오류"}\n\n`)
            );
            controller.close();
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        });
      }) as typeof fetch;

      const errRes = await streamAinTalkMessage({
        roomId: 'all-hands',
        body: 'err',
        requestApprovalEmail: false,
        lang: 'ko',
        chairmanToken: 'tok',
      });
      assert.equal(errRes.ok, false);
      assert.equal(errRes.error, '일시적인 오류');

      // 4) Non-2xx HTTP JSON error returns error message cleanly
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ ok: false, error: '권한이 없습니다.' }), {
          status: 403,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch;
      const httpErrRes = await streamAinTalkMessage({
        roomId: 'all-hands',
        body: 'unauth',
        requestApprovalEmail: false,
        lang: 'ko',
        chairmanToken: '',
      });
      assert.equal(httpErrRes.ok, false);
      assert.equal(httpErrRes.error, '권한이 없습니다.');

      // 5) Abrupt SSE EOF without `done` event fails cleanly
      globalThis.fetch = (async () => {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(enc.encode(`event: text_delta\ndata: {"delta":"partial"}\n\n`));
            controller.close();
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        });
      }) as typeof fetch;
      const eofRes = await streamAinTalkMessage({
        roomId: 'all-hands',
        body: 'eof',
        requestApprovalEmail: false,
        lang: 'ko',
        chairmanToken: 'tok',
      });
      assert.equal(eofRes.ok, false);
      assert.match(String(eofRes.error || ''), /완료하지 못했습니다/);

      // 6) Non-SSE content-type falls back cleanly to POST /api/dev-hq/ain-talk/messages
      const urls: string[] = [];
      globalThis.fetch = (async (url: string | URL) => {
        urls.push(String(url));
        return new Response(JSON.stringify({ ok: true, approvalEmailSent: false }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch;

      const fallbackRes = await streamAinTalkMessage({
        roomId: 'all-hands',
        body: 'fallback',
        requestApprovalEmail: false,
        lang: 'ko',
        chairmanToken: 'tok',
      });
      assert.equal(fallbackRes.ok, true);
      assert.deepEqual(urls, ['/api/dev-hq/ain-talk/stream', '/api/dev-hq/ain-talk/messages']);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});

describe('[UPM-OPS-04] Wave 2 Admin CBT Triage & Analytics A2UI 1.0 Surfaces', () => {
  it('builds valid CBT triage ApprovalActionCard + embedded ChecklistGroup and strips unsafe/out-of-repo runUrls', () => {
    const unsafeUrls = [
      'javascript:alert(1)',
      'https://evil.example/RaymandooMoon/Ainventory/actions/runs/1',
      'https://github.com/evil-org/other-repo/actions/runs/1',
      'https://user:pass@github.com/RaymandooMoon/Ainventory/actions/runs/1',
      'https://github.com:8443/RaymandooMoon/Ainventory/actions/runs/1',
    ];

    for (const badUrl of unsafeUrls) {
      const { plan, a2uiMessages } = buildCbtFeedbackTriageA2uiMessages({
        report: {
          id: 142,
          category: 'bug',
          severity: 'high',
          route: '/app',
          message: '옷 등록 화면에서 사진 로딩 지연',
          workflow_run_url: badUrl,
          triage_plan: {
            rootCauseKo: '고해상도 이미지 디코딩 지연',
            proposedFixKo: '워커 스레드 다운샘플링 적용',
            implementationSteps: ['프리패치 적용', '리사이징 워커 분리', '회귀 테스트 통과'],
            targetFiles: ['src/App.jsx', '../etc/passwd'],
            riskLevel: 'low',
          },
        },
        lang: 'ko',
      });
      assert.equal(plan.riskLevel, 'low');
      assert.deepEqual(plan.targetFiles, ['src/App.jsx']);
      assertAllValidA2ui(a2uiMessages);
      const serverCard = a2uiMessages[0].createSurface.components.find(
        (c: { id?: string }) => c.id === 'cbt_approval_card'
      );
      assert.equal(serverCard?.runUrl, undefined, `Expected unsafe URL stripped: ${badUrl}`);

      const clientFallback = buildClientCbtApprovalA2uiMessages(
        {
          id: 142,
          category: 'bug',
          severity: 'high',
          status: 'triaged',
          message: '사진 로딩 지연',
          created_at: new Date().toISOString(),
          workflow_run_url: badUrl,
        },
        'ko'
      );
      assertAllValidA2ui(clientFallback);
      const clientFirst = clientFallback[0];
      assert.ok(clientFirst && 'createSurface' in clientFirst);
      const clientCard = clientFirst.createSurface.components?.find(
        (c) => c.id === 'cbt_approval_card'
      );
      assert.equal(clientCard?.runUrl, undefined, `Client fallback must strip unsafe URL: ${badUrl}`);
    }

    // Validator blocks prototype-pollution IDs & unsafe URLs inside dataModel / updateDataModel (M-2)
    for (const forbiddenId of ['__proto__', 'constructor', 'prototype']) {
      const badSurfaceId = validateA2uiMessage({
        version: '1.0',
        createSurface: {
          surfaceId: forbiddenId,
          catalogId: ATELIER_CATALOG_ID,
          components: [{ id: 'root', component: 'Column', children: [] }],
        },
      });
      assert.equal(badSurfaceId.ok, false, `Expected surfaceId "${forbiddenId}" to be rejected`);

      const badCompId = validateA2uiMessage({
        version: '1.0',
        createSurface: {
          surfaceId: 'valid_surface',
          catalogId: ATELIER_CATALOG_ID,
          components: [{ id: forbiddenId, component: 'Column', children: [] }],
        },
      });
      assert.equal(badCompId.ok, false, `Expected component id "${forbiddenId}" to be rejected`);
    }

    const badDataModelUrl = validateA2uiMessage({
      version: '1.0',
      createSurface: {
        surfaceId: 'bad_dm_url',
        catalogId: ATELIER_CATALOG_ID,
        components: [{ id: 'root', component: 'ApprovalActionCard', runUrl: { '@path': '/approval/runUrl' } }],
        dataModel: { approval: { runUrl: 'javascript:alert(1)' } },
      },
    });
    assert.equal(badDataModelUrl.ok, false);
    assert.equal(badDataModelUrl.error?.code, 'UNSAFE_URL');

    const badUpdateUrl = validateA2uiMessage({
      version: '1.0',
      updateDataModel: {
        surfaceId: 'bad_dm_url',
        path: '/approval/runUrl',
        value: 'javascript:alert(1)',
      },
    });
    assert.equal(badUpdateUrl.ok, false);
    assert.equal(badUpdateUrl.error?.code, 'UNSAFE_URL');

    // Valid repo-scoped GitHub Actions URL is preserved cleanly
    const clientMessages = buildClientCbtApprovalA2uiMessages(
      {
        id: 142,
        category: 'bug',
        severity: 'high',
        status: 'triaged',
        message: '사진 로딩 지연',
        created_at: new Date().toISOString(),
        workflow_run_url: 'https://github.com/RaymandooMoon/Ainventory/actions/runs/999',
        triage_plan: {
          rootCauseKo: '고해상도 디코딩 지연',
          proposedFixKo: '비동기 다운샘플링',
          implementationSteps: ['1단계', '2단계'],
          targetFiles: ['src/App.jsx'],
          riskLevel: 'low',
        },
      },
      'ko'
    );
    assertAllValidA2ui(clientMessages);
    const validFirst = clientMessages[0];
    assert.ok(validFirst && 'createSurface' in validFirst);
    const validClientCard = validFirst.createSurface.components?.find(
      (c) => c.id === 'cbt_approval_card'
    );
    assert.equal(
      validClientCard?.runUrl,
      'https://github.com/RaymandooMoon/Ainventory/actions/runs/999'
    );
    // QC Critical Gap #1: server triage and client KO/EN fallback MUST share identical stable surfaceId
    const serverTriageSurface = buildCbtFeedbackTriageA2uiMessages({
      report: { id: 142, category: 'bug', severity: 'high', message: '지연' },
      lang: 'ko',
    }).a2uiMessages[0];
    const clientEnSurface = buildClientCbtApprovalA2uiMessages(
      { id: 142, category: 'bug', severity: 'high', status: 'triaged', message: 'lag', created_at: new Date().toISOString() },
      'en'
    )[0];
    assert.ok(clientEnSurface && 'createSurface' in clientEnSurface);
    assert.equal(serverTriageSurface.createSurface.surfaceId, 'cbt_approval_142');
    assert.equal(validFirst.createSurface.surfaceId, 'cbt_approval_142');
    assert.equal(clientEnSurface.createSurface.surfaceId, 'cbt_approval_142');
  });

  it('builds deterministic AI Diagnostic Brief A2UI 1.0 surface and propagates CBT approve/reject errors (C3)', async () => {
    const briefKo = buildCbtAnalyticsDiagnosticA2uiMessages({
      report: {
        kpis: { totalRegisteredUsers: 100, activeUsers7d: 58, d7RetentionPct: 42, avgWardrobeItems: 9.4 },
        funnel: [
          { key: 'signup', labelKo: '회원가입 완료', labelEn: 'Signed Up', count: 100, pct: 100 },
          { key: 'onboarding_complete', labelKo: '온보딩 완료', labelEn: 'Onboarding Done', count: 80, pct: 80 },
          { key: 'first_garment', labelKo: '첫 옷 등록', labelEn: 'First Garment', count: 49, pct: 49 },
        ],
      },
      pendingApprovalCount: 2,
      lang: 'ko',
    });
    assertAllValidA2ui(briefKo);
    const briefJson = JSON.stringify(briefKo);
    assert.ok(briefJson.includes('첫 옷 등록 -31%p'));
    assert.ok(briefJson.includes('42%'));
    assert.ok(briefJson.includes('2건'));

    let jumped = false;
    await dispatchCbtA2uiAction(
      {
        surfaceId: 'cbt_analytics_brief_ko',
        sourceComponentId: 'brief_jump_btn',
        name: 'navigateTab',
        userActivated: true,
        payload: { tab: 'feedback' },
      },
      { onNavigateFeedbackTab: () => { jumped = true; } }
    );
    assert.equal(jumped, true);

    let approvedMode: string | null = null;
    await dispatchCbtA2uiAction(
      {
        surfaceId: 'cbt_triage_142',
        sourceComponentId: 'cbt_approval_card',
        name: 'approveDirective',
        userActivated: true,
        payload: { directiveId: '142', approvalMode: 'pr_only', decision: 'approve' },
      },
      {
        onApprove: async (mode) => {
          approvedMode = mode;
        },
      }
    );
    assert.equal(approvedMode, 'pr_only');

    let rejected = false;
    await dispatchCbtA2uiAction(
      {
        surfaceId: 'cbt_triage_142',
        sourceComponentId: 'cbt_approval_card',
        name: 'approveDirective',
        userActivated: true,
        payload: { directiveId: '142', decision: 'reject' },
      },
      {
        onReject: async () => {
          rejected = true;
        },
      }
    );
    assert.equal(rejected, true);

    // Failed backend approve MUST reject so A2uiSurfaceRenderer does NOT lock the card
    await assert.rejects(
      () =>
        dispatchCbtA2uiAction(
          {
            surfaceId: 'cbt_triage_142',
            sourceComponentId: 'cbt_approval_card',
            name: 'approveDirective',
            userActivated: true,
            payload: { directiveId: '142', approvalMode: 'auto_deploy', decision: 'approve' },
          },
          {
            onApprove: async () => {
              throw new Error('BACKEND_500');
            },
          }
        ),
      /BACKEND_500/
    );

    // MEDIUM-1 & QC Important #4: dispatchCbtA2uiAction MUST fail closed on invalid decision/mode/target/missing handler
    await assert.rejects(
      () =>
        dispatchCbtA2uiAction(
          {
            surfaceId: 'cbt_triage_142',
            sourceComponentId: 'cbt_approval_card',
            name: 'approveDirective',
            userActivated: true,
            payload: { directiveId: '142', decision: 'cancel', approvalMode: 'invalid_mode' },
          },
          { onApprove: async () => {} }
        ),
      /UNSUPPORTED_DECISION/
    );
    await assert.rejects(
      () =>
        dispatchCbtA2uiAction(
          {
            surfaceId: 'cbt_triage_142',
            sourceComponentId: 'cbt_approval_card',
            name: 'approveDirective',
            userActivated: true,
            payload: { directiveId: '142', decision: 'approve', approvalMode: 'invalid_mode' },
          },
          { onApprove: async () => {} }
        ),
      /INVALID_APPROVAL_MODE/
    );
    await assert.rejects(
      () =>
        dispatchCbtA2uiAction(
          {
            surfaceId: 'cbt_triage_142',
            sourceComponentId: 'cbt_approval_card',
            name: 'approveDirective',
            userActivated: true,
            payload: {
              directiveId: '142',
              approvalTarget: 'ain_talk',
              decision: 'approve',
              approvalMode: 'pr_only',
            },
          },
          { onApprove: async () => {} }
        ),
      /INVALID_APPROVAL_TARGET/
    );
    await assert.rejects(
      () =>
        dispatchCbtA2uiAction(
          {
            surfaceId: 'cbt_triage_142',
            sourceComponentId: 'cbt_approval_card',
            name: 'approveDirective',
            userActivated: true,
            payload: { directiveId: '142', decision: 'approve', approvalMode: 'pr_only' },
          },
          {}
        ),
      /HANDLER_MISSING/
    );

    await assert.rejects(
      () =>
        dispatchCbtA2uiAction(
          {
            surfaceId: 'cbt_triage_142',
            sourceComponentId: 'cbt_approval_card',
            name: 'approveDirective',
            userActivated: false,
            payload: { directiveId: '142', approvalMode: 'auto_deploy', decision: 'approve' },
          },
          {}
        ),
      /USER_ACTIVATION_REQUIRED/
    );

    // MEDIUM-3: Object.prototype property names MUST NOT crash canInvokeAtelierFunction or validateA2uiMessage
    for (const protoFn of ['constructor', 'toString', 'valueOf', '__proto__']) {
      const perm = canInvokeAtelierFunction(protoFn, 'agent', false);
      assert.equal(perm.ok, false);
      assert.equal(perm.code, 'CALLER_FORBIDDEN');
      const valRes = validateA2uiMessage({
        version: '1.0',
        callRendererFunction: {
          surfaceId: 'safe_surface',
          functionCallId: 'fn_1',
          callFunction: { '@call': protoFn },
        },
      });
      assert.equal(valRes.ok, false);
      assert.equal(valRes.error?.code, 'CALLER_FORBIDDEN');
    }

    // LOW-3: Arrays in updateDataModel.value & agentFunctionResponse.result strip prototype-pollution keys
    const arrMsg = validateA2uiMessage({
      version: '1.0',
      updateDataModel: {
        surfaceId: 'safe_surface',
        path: '/items',
        value: [JSON.parse('{"label":"ok","__proto__":{"polluted":true},"constructor":"bad"}')],
      },
    });
    assert.equal(arrMsg.ok, true);
    if (arrMsg.ok && arrMsg.message && 'updateDataModel' in arrMsg.message) {
      const first = (arrMsg.message.updateDataModel.value as Array<Record<string, unknown>>)[0];
      assert.equal(Object.prototype.hasOwnProperty.call(first, '__proto__'), false);
      assert.equal(Object.prototype.hasOwnProperty.call(first, 'constructor'), false);
      assert.equal(first.label, 'ok');
    }
    const respMsg = validateA2uiMessage({
      version: '1.0',
      agentFunctionResponse: {
        surfaceId: 'safe_surface',
        functionCallId: 'fn_2',
        result: JSON.parse('{"ok":true,"__proto__":{"p":1},"prototype":"x"}'),
      },
    });
    assert.equal(respMsg.ok, true);
    if (respMsg.ok && respMsg.message && 'agentFunctionResponse' in respMsg.message) {
      const resObj = respMsg.message.agentFunctionResponse.result as Record<string, unknown>;
      assert.equal(Object.prototype.hasOwnProperty.call(resObj, '__proto__'), false);
      assert.equal(Object.prototype.hasOwnProperty.call(resObj, 'prototype'), false);
      assert.equal(resObj.ok, true);
    }
  });

  it('keeps all modified and new Wave 2 client/server source files within the 800-line modularity limit', () => {
    const wave2Files = [
      'server/a2uiOpsBuilder.js',
      'src/a2ui/AtelierCatalog.tsx',
      'src/a2ui/AtelierOpsCards.tsx',
      'src/a2ui/A2uiSurfaceRenderer.tsx',
      'src/a2ui/a2uiValidator.ts',
      'src/a2ui/a2uiSurfaceStore.ts',
      'src/dev-hq/AinTalkWidget.tsx',
      'src/dev-hq/AinTalkMessageFeed.tsx',
      'src/dev-hq/AinTalkComposerRow.tsx',
      'src/dev-hq/ainTalkTypes.ts',
      'src/dev-hq/ainTalkA2uiActions.ts',
      'src/components/admin/AdminCbtA2uiBridge.ts',
      'src/components/admin/AdminCbtApprovalBlock.tsx',
      'src/components/admin/AdminCbtFeedbackPanel.tsx',
      'src/components/admin/AdminCbtAnalyticsPanel.tsx',
    ];
    for (const rel of wave2Files) {
      const lineCount = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8').split('\n').length;
      assert.ok(lineCount <= 800, `${rel} exceeded 800 lines (${lineCount})`);
    }
  });
});

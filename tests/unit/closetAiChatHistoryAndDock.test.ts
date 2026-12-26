import assert from 'node:assert/strict';
import fs from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import { describe, it } from 'node:test';
import { runInNewContext } from 'node:vm';

import {
  buildClosetContextDigest,
  deriveClosetAiSessionTitle,
  normalizeClosetAiSessionId,
} from '../../server/closetAiChatService.js';
import { logAiWearToday, recordAiShoppingPass } from '../../src/services/alwaysOnAiService.ts';
import {
  buildClosetAiHistoryStorageKey,
  clearCachedClosetAiHistory,
  formatClosetAiBubbleText,
  formatClosetChatTimestamp,
  loadCachedClosetAiHistory,
  mergeRemoteAndCachedSessions,
  removeCachedSession,
  saveCachedClosetAiHistory,
  upsertCachedSessionMessages,
} from '../../src/services/closetAiHistoryStore.ts';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem(key: string) {
      return map.has(key) ? (map.get(key) ?? null) : null;
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
    removeItem(key: string) {
      map.delete(key);
    },
  };
}

describe('[UPM-AI-01] Closet AI Chat History Store & Bottom Dock AI Trigger', () => {
  it('derives clean titles and validates session IDs safely', () => {
    assert.equal(deriveClosetAiSessionTitle('  오늘   출근\n코디 추천해줘  '), '오늘 출근 코디 추천해줘');
    const longPrompt = '가'.repeat(60);
    const trimmed = deriveClosetAiSessionTitle(longPrompt);
    assert.ok(trimmed.length <= 42);
    assert.ok(trimmed.endsWith('…'));

    assert.equal(normalizeClosetAiSessionId('cai_0123456789abcdef'), 'cai_0123456789abcdef');
    assert.equal(normalizeClosetAiSessionId('short'), null);
    assert.equal(normalizeClosetAiSessionId('../escape/id'), null);
  });

  it('persists, merges, updates, and removes per-user chat history immutably', () => {
    const storage = createMemoryStorage();
    assert.equal(buildClosetAiHistoryStorageKey(42), 'ainventory_closet_ai_history_v1:42');
    assert.equal(buildClosetAiHistoryStorageKey(null), 'ainventory_closet_ai_history_v1:guest');

    const empty = loadCachedClosetAiHistory(42, storage);
    assert.equal(empty.sessions.length, 0);
    assert.equal(empty.activeSessionId, null);

    const s1 = {
      id: 'cai_session_1001',
      closetKey: 'user_42',
      title: '오늘 출근 코디 추천해줘',
      lastMessagePreview: '네이비 블레이저와 화이트 셔츠 조합입니다.',
      messageCount: 2,
      createdAt: '2026-12-06T08:00:00.000Z',
      updatedAt: '2026-12-06T08:01:00.000Z',
    };
    const m1 = [
      {
        id: 'cmsg_1',
        sessionId: s1.id,
        role: 'user' as const,
        content: '오늘 출근 코디 추천해줘',
        suggestedGarmentIds: [],
        createdAt: '2026-12-06T08:00:00.000Z',
      },
      {
        id: 'cmsg_2',
        sessionId: s1.id,
        role: 'assistant' as const,
        content: '네이비 블레이저와 화이트 셔츠 조합입니다.',
        suggestedGarmentIds: [12],
        createdAt: '2026-12-06T08:01:00.000Z',
      },
    ];

    const afterUpsert = upsertCachedSessionMessages(empty, s1, m1);
    assert.equal(empty.sessions.length, 0, 'Original state must not be mutated');
    assert.equal(afterUpsert.activeSessionId, s1.id);
    assert.equal(afterUpsert.sessions.length, 1);

    saveCachedClosetAiHistory(42, afterUpsert, storage);
    const reloaded = loadCachedClosetAiHistory(42, storage);
    assert.equal(reloaded.activeSessionId, s1.id);
    assert.equal(reloaded.messagesBySession[s1.id]?.length, 2);

    // Account isolation: user 99 sees empty cache
    assert.equal(loadCachedClosetAiHistory(99, storage).sessions.length, 0);

    // Merging remote sessions preserves cached messages for retained IDs & orders newest first
    const s2 = {
      id: 'cai_session_2002',
      closetKey: 'user_42',
      title: '잠자는 옷 활용법',
      lastMessagePreview: '착용 0회 니트부터 시작해 보세요.',
      messageCount: 2,
      createdAt: '2026-12-06T09:00:00.000Z',
      updatedAt: '2026-12-06T09:05:00.000Z',
    };
    const merged = mergeRemoteAndCachedSessions([s1, s2], reloaded);
    assert.equal(merged.sessions[0].id, s2.id);
    assert.equal(merged.messagesBySession[s1.id]?.length, 2);

    // Deleting active session clears activeSessionId cleanly
    const afterRemove = removeCachedSession(merged, s1.id);
    assert.equal(afterRemove.activeSessionId, null);
    assert.equal(afterRemove.sessions.length, 1);
    assert.equal(afterRemove.messagesBySession[s1.id], undefined);

    // Clearing user cache removes stored history completely (PIPA / logout cleanup)
    clearCachedClosetAiHistory(42, storage);
    assert.equal(loadCachedClosetAiHistory(42, storage).sessions.length, 0);
  });

  it('formats chat timestamps cleanly in Korean and English', () => {
    const now = new Date(2026, 11, 6, 15, 30, 0);
    const todayIso = new Date(2026, 11, 6, 9, 5, 0).toISOString();
    const yesterdayIso = new Date(2026, 11, 5, 19, 42, 0).toISOString();
    const earlierIso = new Date(2026, 10, 20, 11, 15, 0).toISOString();

    assert.equal(formatClosetChatTimestamp(todayIso, 'ko', now), '오늘 09:05');
    assert.equal(formatClosetChatTimestamp(todayIso, 'en', now), 'Today 09:05');
    assert.equal(formatClosetChatTimestamp(yesterdayIso, 'ko', now), '어제 19:42');
    assert.equal(formatClosetChatTimestamp(yesterdayIso, 'en', now), 'Yesterday 19:42');
    assert.equal(formatClosetChatTimestamp(earlierIso, 'ko', now), '11월 20일 11:15');
    assert.equal(formatClosetChatTimestamp(earlierIso, 'en', now), '11/20 11:15');
  });

  it('wires #floating-ai-chat-btn to WeatherGlassThreeOverlay and bottom dock right of Stats', () => {
    const overlaySrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/ui/WeatherGlassThreeOverlay.tsx'),
      'utf8'
    );
    assert.ok(
      overlaySrc.includes("'#floating-ai-chat-btn'"),
      'Bottom AI Chat button must participate in WebGL weather glass shader pass'
    );

    const tabBarSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/ui/BottomTabBar.tsx'),
      'utf8'
    );
    assert.ok(tabBarSrc.includes('id="floating-ai-chat-btn"'));
    assert.ok(tabBarSrc.includes('data-bottom-ai-chat-btn="true"'));
    assert.ok(tabBarSrc.includes('className="ui-bottom-dock-cluster"'));
    assert.ok(tabBarSrc.includes('<WeatherGlassDecorator compact hideParticles />'));

    const sheetSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/ai/AlwaysOnClosetAiSheet.tsx'),
      'utf8'
    );
    const chromeSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/ai/ClosetAiSheetChrome.tsx'),
      'utf8'
    );
    const sheetAndChromeSrc = `${sheetSrc}\n${chromeSrc}`;
    const historyPanelSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/ai/ClosetAiHistoryPanel.tsx'),
      'utf8'
    );
    assert.ok(sheetSrc.includes('ClosetAiSheetChrome'));
    assert.ok(sheetAndChromeSrc.includes('data-closet-ai-history-toggle="true"'));
    assert.ok(sheetAndChromeSrc.includes('data-closet-ai-new-chat="true"'));
    assert.ok(sheetAndChromeSrc.includes('data-closet-ai-minimize="true"'));
    assert.ok(sheetSrc.includes('data-closet-ai-dock-mode={dockMode}'));
    assert.ok(sheetAndChromeSrc.includes('className="ai-dock-minibar"'));
    assert.ok(historyPanelSrc.includes('data-closet-ai-history-panel="true"'));
    assert.ok(historyPanelSrc.includes('data-closet-ai-delete-session={session.id}'));
  });

  it('formats [#ID] citations into clean garment names and replaces legacy repetition loops', () => {
    const garmentMap = new Map([
      [1132, { name: '블랙 캐시미어 니트', brand: 'Lemaire' }],
      [1135, { name: '차콜 울 슬랙스' }],
    ]);

    assert.equal(
      formatClosetAiBubbleText('Lemaire 블랙 캐시미어 니트 [#1132]에 [#1135]를 추천해요.', garmentMap, 'ko'),
      'Lemaire 블랙 캐시미어 니트에 차콜 울 슬랙스를 추천해요.'
    );

    const brokenLegacy = '[#1132] 대신 [#1132]의 블랙 무드에 맞춰 '.repeat(12) + '[#';
    const cleaned = formatClosetAiBubbleText(brokenLegacy, garmentMap, 'ko');
    assert.ok(cleaned.includes('다시 질문해 주시면'));
    assert.equal(cleaned.includes('[#1132]'), false);
  });

  it('excludes donated, sold, and archived garments from buildClosetContextDigest', () => {
    const digest = buildClosetContextDigest([
      { id: 1, name: '활성 코트', category: 'outer', status: 'active' },
      { id: 2, name: '기본 상태 셔츠', category: 'top' },
      { id: 3, name: '빈 상태 니트', category: 'top', status: '' },
      { id: 4, name: '위시 팬츠', category: 'bottom', status: 'wishlist' },
      { id: 5, name: '기부한 코트', category: 'outer', status: 'donated' },
      { id: 6, name: '판매한 자켓', category: 'outer', status: ' Sold ' },
      { id: 7, name: '보관한 바지', category: 'bottom', status: 'ARCHIVED' },
    ]);
    assert.equal(digest.totalItems, 4);
    assert.deepEqual(
      digest.items.map((item) => item.id),
      [1, 2, 3, 4]
    );
  });

  it('uses local calendar date instead of UTC date in logAiWearToday', async () => {
    const RealDate = globalThis.Date;
    const origFetch = globalThis.fetch;
    let capturedBody = '';

    const PatchedDate = new Proxy(RealDate, {
      construct(target, args, newTarget) {
        if (args.length === 0) {
          const d = Reflect.construct(target, ['2026-12-25T23:30:00.000Z'], newTarget) as Date;
          Object.defineProperties(d, {
            getFullYear: { value: () => 2026 },
            getMonth: { value: () => 11 },
            getDate: { value: () => 26 },
            toISOString: { value: () => '2026-12-25T23:30:00.000Z' },
          });
          return d;
        }
        return Reflect.construct(target, args, newTarget);
      },
    });

    globalThis.Date = PatchedDate;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedBody = String(init?.body || '');
      return new Response(JSON.stringify({ ok: true, id: 77 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      await logAiWearToday({ closetOwner: 'user_42', itemIds: [12] });
    } finally {
      globalThis.Date = RealDate;
      globalThis.fetch = origFetch;
    }

    const payload = JSON.parse(capturedBody) as { worn_date?: string };
    assert.equal(payload.worn_date, '2026-12-26');
  });

  it('labels rule-based answers clearly in both languages and keeps provider metadata in AlwaysOnClosetAiSheet', () => {
    const sheetSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/ai/AlwaysOnClosetAiSheet.tsx'),
      'utf8'
    );
    assert.ok(sheetSrc.includes("res.answeredBy === 'rules'"));
    assert.ok(sheetSrc.includes("record.providerUsed === 'managed_atelier_stylist'"));
    assert.ok(sheetSrc.includes('AI가 답하지 못해 간단한 옷장 규칙으로 답했어요'));
    assert.ok(sheetSrc.includes('AI could not answer, so this uses simple closet rules'));
    assert.ok(sheetSrc.includes('answeredBy: res.answeredBy'));
    assert.ok(sheetSrc.includes('providerUsed: res.providerUsed'));
    assert.ok(sheetSrc.split('\n').length < 800);
  });

  it('resets sessionLoading on close and prevents an aborted send finally from clearing a newer send', async () => {
    const sheetSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/ai/AlwaysOnClosetAiSheet.tsx'),
      'utf8'
    );
    const closeStart = sheetSrc.indexOf('const handleClose = useCallback(');
    const closeEnd = sheetSrc.indexOf('const syncCacheState = useCallback(');
    const sendStart = sheetSrc.indexOf('const handleSend = useCallback(');
    const sendEnd = sheetSrc.indexOf('const handleA2uiAction = useCallback(');
    assert.ok(closeStart > 0 && closeEnd > closeStart && sendStart > 0 && sendEnd > sendStart);

    const requestEpochRef = { current: 0 };
    const activeAbortRef: { current: AbortController | null } = { current: null };
    let sessionLoading = true;
    let sending = true;
    let streamingStatus: string | null = 'loading';
    let streamingA2ui: unknown[] = [{ version: '1.0' }];
    let closedCount = 0;

    interface StreamCall {
      reject: (err: Error) => void;
      resolve: (val: Record<string, unknown>) => void;
      onStatus?: (st: { label?: string }) => void;
      onA2uiMessage?: (msg: unknown) => void;
    }
    const streamCalls: StreamCall[] = [];

    const handlersCode = `${stripTypeScriptTypes(sheetSrc.slice(closeStart, closeEnd))}\n${stripTypeScriptTypes(sheetSrc.slice(sendStart, sendEnd))}\n;({ handleClose, handleSend })`;
    const { handleClose, handleSend } = runInNewContext(handlersCode, {
      AbortController,
      Array,
      Date,
      useCallback: (fn: unknown) => fn,
      abortActiveStream: () => {
        if (activeAbortRef.current) {
          activeAbortRef.current.abort();
          activeAbortRef.current = null;
        }
      },
      requestEpochRef,
      activeAbortRef,
      setSessionLoading: (val: boolean) => {
        sessionLoading = val;
      },
      setSending: (val: boolean) => {
        sending = val;
      },
      setViewMode: () => {},
      setDockMode: () => {},
      setStreamingStatus: (val: string | null) => {
        streamingStatus = val;
      },
      setStreamingA2uiMessages: (val: unknown) => {
        streamingA2ui = typeof val === 'function' ? (val as (prev: unknown[]) => unknown[])(streamingA2ui) : (val as unknown[]);
      },
      setExhaustedError: () => {},
      setConsentNotice: () => {},
      setHistoryError: () => {},
      setDraft: () => {},
      setMessages: () => {},
      setSessions: () => {},
      setActiveSessionId: () => {},
      setStatus: () => {},
      onClose: () => {
        closedCount += 1;
      },
      clearAiConsentDeclineCooldown: () => {},
      isAiConsentRequiredError: () => false,
      getClosetAiConsentNotice: () => '',
      formatExcludedGarmentsNote: () => '',
      triggerHaptic: () => {},
      tx: (_lang: string, ko: string) => ko,
      upsertCachedSessionMessages: (state: unknown) => state,
      syncCacheState: () => {},
      cacheRef: { current: { sessions: [], messagesBySession: {}, activeSessionId: null } },
      messages: [],
      activeSessionId: null,
      closetKey: 'user_42',
      weather: null,
      lang: 'ko',
      draft: '',
      sending: false,
      sessionLoading: false,
      streamClosetAiChat: (
        _params: unknown,
        cbs: { onStatus?: (st: { label?: string }) => void; onA2uiMessage?: (msg: unknown) => void }
      ) =>
        new Promise<Record<string, unknown>>((resolve, reject) => {
          streamCalls.push({ resolve, reject, onStatus: cbs.onStatus, onA2uiMessage: cbs.onA2uiMessage });
        }),
    }) as {
      handleClose: () => void;
      handleSend: (promptOverride?: string) => Promise<void>;
    };

    handleClose();
    assert.equal(closedCount, 1);
    assert.equal(sessionLoading, false);
    assert.equal(sending, false);
    assert.equal(streamingStatus, null);
    assert.equal(streamingA2ui.length, 0);

    const p1 = handleSend('첫 번째 질문');
    const p2 = handleSend('두 번째 질문');
    assert.equal(streamCalls.length, 2);
    const secondAbortCtrl = activeAbortRef.current;
    assert.ok(secondAbortCtrl);

    streamCalls[1].onStatus?.({ label: '두 번째 응답 정리 중' });
    streamCalls[1].onA2uiMessage?.({ version: '1.0' });
    streamCalls[0].reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
    await p1;
    await new Promise((resolve) => setImmediate(resolve));

    assert.equal(sending, true);
    assert.equal(streamingStatus, '두 번째 응답 정리 중');
    assert.equal(streamingA2ui.length, 1);
    assert.equal(activeAbortRef.current, secondAbortCtrl);

    streamCalls[1].resolve({
      ok: true,
      reply: '새 추천입니다.',
      providerUsed: 'managed_gemini',
      modelUsed: 'test-model',
      creditsCharged: 1,
      creditsRemaining: 9,
      creditsTotal: 10,
      suggestedGarmentIds: [],
      closetItemCount: 0,
      sessionId: 'cai_12345678',
    });
    await p2;

    assert.equal(sending, false);
    assert.equal(streamingStatus, null);
    assert.equal(streamingA2ui.length, 0);
    assert.equal(activeAbortRef.current, null);
  });

  it('sends decision skip instead of skipped in recordAiShoppingPass', async () => {
    const origFetch = globalThis.fetch;
    const decisions: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/shopping/analyze')) {
        return new Response(JSON.stringify({ checkId: 55 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/shopping/decision')) {
        const body = JSON.parse(String(init?.body || '{}')) as { decision?: string };
        decisions.push(String(body.decision || ''));
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as typeof fetch;

    try {
      await recordAiShoppingPass({ closetOwner: 'user_42', candidateName: '블랙 코트', price: 320000 });
      await recordAiShoppingPass({
        closetOwner: 'user_42',
        candidateName: '블랙 코트',
        price: 320000,
        decision: 'skipped',
      });
      await recordAiShoppingPass({
        closetOwner: 'user_42',
        candidateName: '블랙 코트',
        price: 320000,
        decision: 'wishlist',
      });
    } finally {
      globalThis.fetch = origFetch;
    }

    assert.deepEqual(decisions, ['skip', 'skip', 'wishlist']);
  });
});

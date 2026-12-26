import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test, { type TestContext } from 'node:test';

const styles = registerHooks({
  load(url, context, next) {
    return url.endsWith('.css') || url.endsWith('.tsx') ? { format: 'module', source: '', shortCircuit: true } : next(url, context);
  },
});
const { createSliceCommandActions } = await import('../../src/dev-hq/exec-slice/execSliceCommandActions.ts');
styles.deregister();

type Notice = { text: string; failed?: boolean };
type State = Parameters<typeof createSliceCommandActions>[0];
const event = { preventDefault() {} } as React.FormEvent;

function setup(t: TestContext, direct: boolean, draft = 'draft', locale = 'ko') {
  const state = { draft, commands: [{ id: 'current' }], sending: false, notice: null as Notice | null, effects: 0 };
  const refresh = t.mock.fn();
  const probe = t.mock.fn(() => { state.effects++; });
  const gen = { current: 0 };
  const timers: Array<() => void> = [];
  Object.assign(globalThis, { window: { setTimeout: (fn: () => void) => timers.push(fn) } });
  t.after(() => { Reflect.deleteProperty(globalThis, 'window'); });
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ ok: true, command: { id: 'sent' } }));
  const edit = (value: React.SetStateAction<string>) => {
    state.draft = typeof value === 'function' ? value(state.draft) : value;
  };
  const notify = (value: Notice | null) => { state.notice = value; };
  const effect = () => { state.effects++; };
  const actions = createSliceCommandActions({
    locale, pack: { tenant: { tenantId: 'first' } }, selectedLive: { id: 'exec-ceo' }, tenantGenerationRef: gen,
    commandInput: draft, globalCommandInput: draft, setCommandInput: edit, setGlobalCommandInput: edit,
    setCommands: (update: (prev: typeof state.commands) => typeof state.commands) => {
      state.commands = update(state.commands);
    },
    setCommandSending: (value: boolean) => { state.sending = value; },
    setCommandFeedback: notify, setGlobalCommandNotice: notify,
    setLatestHeadline: effect, handleRunLiveProbe: probe, rehydrateStateRef: { current: refresh },
    ctrlRef: { current: { triggerRelayBriefing: effect, handlePlatformBridgeEvent: effect } },
  } as unknown as State);
  const submit = () => direct ? actions.handleSendDirectCommand(event) : actions.handleSendGlobalSlashCommand(event);
  const quick = () => direct ? actions.sendDirectiveText(draft) : actions.handleSendGlobalSlashCommand(undefined, '/status');
  return { state, gen, fetch, submit, quick, timers, refresh, probe };
}

for (const direct of [true, false]) {
  const kind = direct ? 'direct' : 'global';
  for (const failure of [false, true]) {
    test(`${kind} ignores late ${failure ? 'failure' : 'success'} after tenant change`, async t => {
      const { state, gen, fetch, submit } = setup(t, direct);
      if (failure) fetch.mock.mockImplementation(async () => { throw new Error('offline'); });
      const pending = submit();
      gen.current++;
      state.notice = { text: 'new' };
      state.draft = 'new';
      state.commands = [{ id: 'new' }];
      await pending;
      assert.deepEqual(state, { draft: 'new', commands: [{ id: 'new' }], sending: true, notice: { text: 'new' }, effects: 0 });
    });

    test(`${kind} quick command preserves draft on ${failure ? 'failure' : 'success'}`, async t => {
      const { state, fetch, quick } = setup(t, direct);
      if (failure) fetch.mock.mockImplementation(async () => new Response(null, { status: 400 }));
      await quick();
      assert.equal(fetch.mock.callCount(), 1);
      assert.equal(state.draft, 'draft');
    });
  }

  test(`${kind} refused or unreachable orders report the outcome and move nothing`, async t => {
    const unreachable = async () => { throw new Error('unreachable'); };
    const failures = [
      unreachable,
      async () => new Response(null, { status: 401 }),
      async () => Response.json({ ok: false }),
    ];
    for (const [locale, notSent, kept] of [['ko', '보내지 못했어요.', ' 적은 내용은 그대로 있어요.'], ['en', 'Not sent.', ' Your text is still here.']]) {
      for (const failure of failures) {
        const { state, fetch, submit, quick, refresh } = setup(t, direct, 'draft', locale);
        const unknown = locale === 'en' ? 'Could not confirm it was sent. Please check the list.' : '보냈는지 확인하지 못했어요. 목록을 확인해 주세요.';
        fetch.mock.mockImplementation(failure);
        await submit();
        assert.deepEqual(state.notice, { failed: true, text: failure === unreachable ? unknown : notSent + kept });
        assert.equal(state.effects, 0);
        assert.equal(state.draft, 'draft');
        await quick();
        assert.deepEqual(state.notice, { failed: true, text: failure === unreachable ? unknown : notSent });
        assert.equal(refresh.mock.callCount(), failure === unreachable ? 2 : 0);
        assert.equal(state.effects, 0);
        assert.deepEqual(state.commands, [{ id: 'current' }]);
      }
    }
  });

  test(`${kind} accepted orders are not marked as failed`, async t => {
    const { state, submit } = setup(t, direct);
    await submit();
    assert.ok(state.notice?.text);
    assert.equal(state.notice.failed, undefined);
  });

  test(`${kind} only clears the accepted unchanged draft`, async t => {
    const { state, fetch, submit, timers, gen } = setup(t, direct);
    fetch.mock.mockImplementationOnce(async () => new Response(null, { status: 400 }));
    await submit();
    assert.equal(state.draft, 'draft');
    fetch.mock.mockImplementationOnce(async () => Response.json({ ok: false }));
    await submit();
    assert.equal(state.draft, 'draft');
    const pending = submit();
    state.draft = 'edited';
    await pending;
    assert.equal(state.draft, 'edited');
    state.draft = 'draft';
    await submit();
    assert.equal(state.draft, '');
    gen.current++;
    state.notice = { text: 'new' };
    timers.forEach(fn => fn());
    assert.deepEqual(state.notice, { text: 'new' });
  });

  test(`${kind} keeps oversized input without sending`, async t => {
    const draft = '가'.repeat(240) + 'X';
    const { state, fetch, submit } = setup(t, direct, draft);
    await submit();
    assert.equal(fetch.mock.callCount(), 0);
    assert.equal(state.draft, draft);
  });
}

test('status probes only after acceptance in the same tenant', async t => {
  const { quick, fetch, probe, gen } = setup(t, false);
  fetch.mock.mockImplementationOnce(async () => new Response(null, { status: 403 }));
  await quick();
  fetch.mock.mockImplementationOnce(async () => Response.json({ ok: false }));
  await quick();
  const accepted = quick();
  const beforeAcceptance = probe.mock.callCount();
  await accepted;
  assert.equal(beforeAcceptance, 0);
  assert.equal(probe.mock.callCount(), 1);
  const late = quick();
  gen.current++;
  await late;
  assert.equal(probe.mock.callCount(), 1);
});

test('direct command reports the returned dispatch mode in both languages', async t => {
  for (const [locale, worker, queued] of [
    ['ko', '연결된 작업자에게 전달했어요.', '대기열에 넣었어요.'],
    ['en', 'Sent to the connected worker.', 'Added to the queue.'],
  ]) {
    const { state, fetch, submit } = setup(t, true, 'draft', locale);
    for (const dispatchMode of ['oauth-worker', 'mcp-pull', undefined]) {
      fetch.mock.mockImplementation(async () => Response.json({ command: { id: 'sent', dispatchMode } }));
      await submit();
      assert.equal(state.notice?.text, dispatchMode === 'oauth-worker' ? worker : queued);
    }
  }
});

test('a timeout keeps the direct draft and checks the list once', async t => {
  const { fetch, state, refresh, submit } = setup(t, true);
  fetch.mock.mockImplementation(async () => { throw new DOMException('timeout', 'TimeoutError'); });
  await submit();
  assert.equal(state.notice?.text, '보냈는지 확인하지 못했어요. 목록을 확인해 주세요.');
  assert.equal(state.draft, 'draft');
  assert.equal(refresh.mock.callCount(), 1);
});

test('quick prefixes replace only an initial command word and preserve the subject', async () => {
  const { prefixSlashCommand } = await import('../../src/dev-hq/exec-slice/slashCommandParser.ts');
  for (const prefix of ['/goal', '/meeting', '/deploy']) {
    assert.equal(prefixSlashCommand('', prefix), prefix + ' ');
    assert.equal(prefixSlashCommand('작성 중 ', prefix), prefix + ' 작성 중 ');
    assert.equal(prefixSlashCommand(' /MEETING 작성 중', prefix), prefix + ' 작성 중');
    assert.equal(prefixSlashCommand('/deploy', prefix), prefix + ' ');
    assert.equal(prefixSlashCommand('/goalkeeper', prefix), prefix + ' /goalkeeper');
    assert.equal(prefixSlashCommand('/goal check /deploy', prefix), prefix + ' check /deploy');
  }
});

test('AinTalk keeps reused IDs distinct in the room and all-hands, merging only repeats', async () => {
  const talk = await import('../../src/dev-hq/ainTalkTypes.ts');
  const first = { id: 7, roomId: 'product', senderId: 'a', createdAtMs: 1, createdAt: 't1', bodyEn: 'one' } as const;
  const messages = [first, { ...first, senderId: 'b' }, { ...first, createdAt: 't2' },
    { ...first, createdAt: undefined }, { ...first, createdAt: undefined, createdAtMs: 2 }, first] as unknown as import('../../src/dev-hq/ainTalkTypes.ts').AinTalkServerMessage[];
  const rooms = talk.buildAinTalkMessagesByRoom({ serverMessages: messages, simDialogues: [], chairmanAuthenticated: false, locale: 'en' });
  for (const room of [rooms.product, rooms['all-hands']]) {
    const shown = room.filter(m => m.bodyEn === 'one');
    assert.equal(shown.length, 5);
    assert.equal(new Set(shown.map(m => m.key)).size, 5);
  }
  const merged = talk.mergeAinTalkMessages(messages, [{ ...messages[0], bodyEn: 'updated' }]);
  assert.equal(merged.length, 5);
  assert.equal(merged[0].bodyEn, 'updated');
});

for (const locale of ['ko', 'en']) {
  test(`practice signal confirms only server receipt (${locale})`, async t => {
    const request = t.mock.method(globalThis, 'fetch', async () => Response.json({ ok: true }, { status: 202 }));
    const actions = createSliceCommandActions({
      locale, pack: { tenant: { tenantId: 'sample' } }, ctrlRef: { current: null },
    } as unknown as State);
    const en = locale === 'en';
    const result = await actions.handleSendOnboardingTestSignal();
    assert.equal(result.message, en ? 'The server accepted the practice signal.' : '서버가 연습 신호를 받았어요.');
    const note = JSON.parse(String(request.mock.calls[0].arguments[1]?.body)).note;
    assert.equal(note, en ? 'Practice signal' : '연습 신호');
    request.mock.mockImplementation(async () => { throw new Error('offline'); });
    const failed = await actions.handleSendOnboardingTestSignal();
    assert.equal(failed.ok, false);
    assert.match(failed.message, en ? /couldn’t confirm/i : /확인하지 못/);
  });
}

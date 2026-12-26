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
    setLatestHeadline: effect, handleRunLiveProbe: effect,
    ctrlRef: { current: { triggerRelayBriefing: effect, handlePlatformBridgeEvent: effect } },
  } as unknown as State);
  const submit = () => direct ? actions.handleSendDirectCommand(event) : actions.handleSendGlobalSlashCommand(event);
  const quick = () => direct ? actions.sendDirectiveText(draft) : actions.handleSendGlobalSlashCommand(undefined, '/status');
  return { state, gen, fetch, submit, quick, timers };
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

  test(`${kind} refused or unreachable orders are shown as not sent and move nothing`, async t => {
    const failures = [
      async () => { throw new Error('unreachable'); },
      async () => new Response(null, { status: 401 }),
      async () => Response.json({ ok: false }),
    ];
    for (const [locale, notSent, kept] of [['ko', '보내지 못했어요.', ' 적은 내용은 그대로 있어요.'], ['en', 'Not sent.', ' Your text is still here.']]) {
      for (const failure of failures) {
        const { state, fetch, submit, quick } = setup(t, direct, 'draft', locale);
        fetch.mock.mockImplementation(failure);
        await submit();
        assert.deepEqual(state.notice, { failed: true, text: notSent + kept });
        assert.equal(state.effects, 0);
        assert.equal(state.draft, 'draft');
        await quick();
        assert.deepEqual(state.notice, { failed: true, text: notSent });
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

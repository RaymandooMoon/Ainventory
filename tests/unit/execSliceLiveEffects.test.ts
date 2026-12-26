import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

// Run the actual state/stream effects with stable refs and React-style dependency changes.
const imports = registerHooks({
  load(url, context, next) {
    const stubs: Record<string, string> = {
      'execSuiteRenderer.ts': 'export function mountExecSuiteSlice(_c, opts) { globalThis.mountedSliceOpts = opts; return { getSnapshot: () => ({ curtainsClosed: false, actors: [] }), applyOfficePack() {}, setSolarHour() {}, setWeather() {}, setLightsMode() {}, setShowWalkmask() {}, setOledTelemetry() {}, setBoardOffice() {}, setInspectorOpen() {}, setActorStatusChips() {}, setThinkingAgent() {}, destroy() {} }; }',
      'useDevLiveBoard.ts': 'export const useDevLiveBoard = () => ({ activity: {}, copy: {} })',
      'useMooncrewOfficeSource.ts': 'export function useMooncrewOfficeSource() { return { office: null, live: false, refresh() {} }; }',
      'execSliceShared.ts': 'export const AgentBrainModelOption = {}, AgentBrainProfileState = {}, WorkerStatusState = {}, createTenantDefaultIntegrations = () => ({}), formatLiveWeatherBadge = null, resolveSliceWeather = null',
    };
    const source = url.endsWith('/react/index.js')
      ? 'export default {}; ' + ['useEffect', 'useCallback', 'useRef'].map(h => `export const ${h} = (...a) => globalThis.liveHooks.${h}(...a);`).join(' ')
      : /\.(css|tsx)$/.test(url) ? '' : stubs[url.split('/').at(-1)!];
    return source === undefined ? next(url, context) : { format: 'module', source, shortCircuit: true };
  },
});

test('tenant edits preserve drafts, tenant switches reset them, and access changes replace the stream', async t => {
  const rehydrateStateRef = { current: null };
  const refs: { current: unknown }[] = [];
  let index = 0;
  const effects = new Map<number, { deps: unknown[]; cleanup?: () => void }>();
  const liveHooks = {
    useRef(current: unknown) { return refs[index++] ??= { current }; },
    useCallback(fn: Function, deps: unknown[]) {
      const slot = index++;
      if (!effects.has(slot) || deps.some((v, i) => v !== effects.get(slot)?.deps[i])) {
        effects.set(slot, { deps });
        refs[slot] = { current: fn };
      }
      return refs[slot].current;
    },
    useEffect(run: () => (() => void) | undefined, deps: unknown[]) {
      if (!deps.includes(rehydrateStateRef)) return;
      const slot = index++;
      const prev = effects.get(slot);
      if (prev && deps.every((v, i) => v === prev.deps[i])) return;
      prev?.cleanup?.();
      effects.set(slot, { deps, cleanup: run() });
    },
  };
  const streams: Source[] = [];
  class Source {
    closed = false;
    listeners = new Map<string, (msg: { data: string }) => void>();
    constructor() { streams.push(this); }
    close() { this.closed = true; }
    addEventListener(name: string, fn: (msg: { data: string }) => void) { this.listeners.set(name, fn); }
    emit(name: string) { this.listeners.get(name)!({ data: JSON.stringify({ id: 'private', title: 'private' }) }); }
  }
  Object.assign(globalThis, { liveHooks, EventSource: Source, window: { location: { search: '' }, setInterval() {}, clearInterval() {} } });
  t.after(() => {
    effects.forEach(e => e.cleanup?.());
    for (const key of ['liveHooks', 'EventSource', 'window']) Reflect.deleteProperty(globalThis, key);
  });
  const { useSliceLiveEffects } = await import('../../src/dev-hq/exec-slice/execSliceLiveEffects.ts').finally(() => imports.deregister());
  const reads: Array<(r: Response) => void> = [];
  t.mock.method(globalThis, 'fetch', (url: string) => {
    return new Promise<Response>(resolve => {
      if (url.endsWith('/state')) reads.push(resolve);
    });
  });
  const tenant = { tenantId: 'first', brandName: 'brand', githubRepo: '', probeUrl: '' };
  const values: Record<string, unknown> = {};
  const state = new Proxy<Record<string, unknown>>({
    pack: { tenant }, ctrlRef: {}, liveOpsTasks: {}, rehydrateStateRef, tenantGenerationRef: { current: 0 }, resetThinkingState() {},
  }, {
    get(obj, prop: string) {
      if (prop.startsWith('set')) return (v: unknown) => { values[prop] = typeof v === 'function' ? v(values[prop]) : v; };
      return obj[prop];
    },
  });
  function Page(signedIn: boolean) {
    index = 0;
    state.chairmanAuthenticated = signedIn;
    useSliceLiveEffects(state as unknown as Parameters<typeof useSliceLiveEffects>[0]);
  }
  Page(false);
  Object.assign(values, { setCommandInput: 'draft', setGlobalCommandInput: 'goal', setLatestHeadline: 'old', setSyncNotice: 'old', setProjectRead: 'read' });
  Object.assign(tenant, { brandName: 'new', githubRepo: 'repo', probeUrl: 'new' });
  Page(false);
  assert.equal(values.setCommandInput, 'draft');
  assert.equal(values.setGlobalCommandInput, 'goal');
  assert.equal(values.setProjectRead, 'read', 'a renamed company keeps its own project status');
  tenant.tenantId = 'second';
  Page(false);
  assert.equal(values.setCommandInput, '');
  assert.equal(values.setGlobalCommandInput, '');
  assert.equal(values.setLatestHeadline, '연동 상태를 읽는 중');
  assert.equal(values.setSyncNotice, null);
  assert.equal(values.setProjectRead, null, 'another company never sees the last one\'s project status');

  const viewer = streams.at(-1)!;
  const before = reads.length;
  Page(true);
  assert.equal(viewer.closed, true);
  assert.equal(reads.length, before + 1);
  const operator = streams.at(-1)!;
  const emit = () => ['approval_update', 'command_update', 'activity_log', 'office_event'].forEach(name => operator.emit(name));
  emit();
  const lists = ['setAllApprovals', 'setCommands', 'setActivityLog'];
  for (const list of lists) assert.equal((values[list] as unknown[]).length, 1);
  assert.equal(values.setLatestHeadline, '[live] private');
  Page(false);
  assert.equal(operator.closed, true);
  assert.notEqual(streams.at(-1), operator);
  assert.equal(reads.length, before + 2);
  emit();
  reads[before](Response.json({ ok: true, commands: [{ id: 'late' }], events: [{ title: 'late' }] }));
  await new Promise(resolve => setImmediate(resolve));
  for (const list of lists) assert.deepEqual(values[list], []);
  assert.equal(values.setLatestHeadline, '연동 상태를 읽는 중');
});

test('toggling notifyIfEnabled keeps the live stream and drafts intact and notifies via latest callback', async t => {
  const rehydrateStateRef = { current: null };
  const tenantGenerationRef = { current: 0 };
  const refs: { current: unknown }[] = [];
  let index = 0;
  const effects = new Map<number, { deps: unknown[]; cleanup?: () => void }>();
  const notifyFns: unknown[] = [];
  const liveHooks = {
    useRef(current: unknown) { return refs[index++] ??= { current }; },
    useCallback(fn: Function, deps: unknown[]) {
      const slot = index++;
      if (!effects.has(slot) || deps.some((v, i) => v !== effects.get(slot)?.deps[i])) {
        effects.set(slot, { deps });
        refs[slot] = { current: fn };
      }
      return refs[slot].current;
    },
    useEffect(run: () => (() => void) | undefined, deps: unknown[]) {
      const isNotify = deps.length === 1 && notifyFns.includes(deps[0]);
      if (!deps.includes(rehydrateStateRef) && !isNotify) return;
      const slot = index++;
      const prev = effects.get(slot);
      if (prev && deps.every((v, i) => v === prev.deps[i])) return;
      prev?.cleanup?.();
      effects.set(slot, { deps, cleanup: run() });
    },
  };
  const streams: Source[] = [];
  class Source {
    closed = false;
    listeners = new Map<string, (msg: { data: string }) => void>();
    constructor() { streams.push(this); }
    close() { this.closed = true; }
    addEventListener(name: string, fn: (msg: { data: string }) => void) { this.listeners.set(name, fn); }
    emit(name: string, payload: unknown) { this.listeners.get(name)!({ data: JSON.stringify(payload) }); }
  }
  Object.assign(globalThis, { liveHooks, EventSource: Source, window: { location: { search: '' }, setInterval() {}, clearInterval() {}, setTimeout() {} } });
  t.after(() => {
    effects.forEach(e => e.cleanup?.());
    for (const key of ['liveHooks', 'EventSource', 'window']) Reflect.deleteProperty(globalThis, key);
  });
  const { useSliceLiveEffects } = await import('../../src/dev-hq/exec-slice/execSliceLiveEffects.ts');
  let stateReads = 0;
  t.mock.method(globalThis, 'fetch', (url: string) => {
    if (url.endsWith('/state')) stateReads += 1;
    return new Promise<Response>(() => {});
  });
  const values: Record<string, unknown> = {};
  const state = new Proxy<Record<string, unknown>>({
    pack: { tenant: { tenantId: 'first', brandName: 'HQ', githubRepo: '', probeUrl: '' } },
    ctrlRef: {},
    liveOpsTasks: {},
    rehydrateStateRef,
    tenantGenerationRef,
    chairmanAuthenticated: true,
    resetThinkingState() {},
  }, {
    get(obj, prop: string) {
      if (prop.startsWith('set')) return (v: unknown) => { values[prop] = typeof v === 'function' ? v(values[prop]) : v; };
      return obj[prop];
    },
  });
  function Page(notifyFn: (title: string, body: string) => void) {
    index = 0;
    notifyFns.push(notifyFn);
    state.notifyIfEnabled = notifyFn;
    useSliceLiveEffects(state as unknown as Parameters<typeof useSliceLiveEffects>[0]);
  }
  const v1Calls: string[] = [];
  const v2Calls: string[] = [];
  Page((t1, b1) => v1Calls.push(`${t1}:${b1}`));
  values.setAllApprovals = [{ id: 'apr_local_1', isSimulated: true, status: 'pending' }, { id: 'a1', status: 'pending' }];
  values.setCommands = [{ id: 'c1' }];
  values.setCommandSending = true;
  const activeStream = streams.at(-1)!;
  const genBefore = tenantGenerationRef.current;
  const readsBefore = stateReads;

  Page((t2, b2) => v2Calls.push(`${t2}:${b2}`));
  assert.equal(activeStream.closed, false);
  assert.equal(streams.at(-1), activeStream);
  assert.equal(tenantGenerationRef.current, genBefore);
  assert.equal(stateReads, readsBefore);
  assert.equal(values.setCommandSending, true);
  assert.equal((values.setAllApprovals as unknown[]).length, 2);
  assert.equal((values.setCommands as unknown[]).length, 1);

  activeStream.emit('office_event', { action: 'ALERT', sourceApp: 'github', title: 'alert-1' });
  activeStream.emit('approval_update', { id: 'a2', status: 'pending', title: 'apr-2' });
  assert.equal(v1Calls.length, 0);
  assert.deepEqual(v2Calls, ['HQ · github:alert-1', 'HQ · 결재 요청:apr-2']);
});

test('onClickSpatialZone reads latest publicViewMode and mooncrewMode for oled-wall clicks', async t => {
  const triggerAgentBrainThink = () => {};
  const refs: { current: unknown }[] = [];
  let index = 0;
  const effects = new Map<number, { deps: unknown[]; cleanup?: () => void }>();
  const liveHooks = {
    useRef(current: unknown) { return refs[index++] ??= { current }; },
    useCallback(fn: Function, deps: unknown[]) {
      const slot = index++;
      if (!effects.has(slot) || deps.some((v, i) => v !== effects.get(slot)?.deps[i])) {
        effects.set(slot, { deps });
        refs[slot] = { current: fn };
      }
      return refs[slot].current;
    },
    useEffect(run: () => (() => void) | undefined, deps: unknown[]) {
      if (deps.length !== 1 || deps[0] !== triggerAgentBrainThink) return;
      const slot = index++;
      const prev = effects.get(slot);
      if (prev && deps.every((v, i) => v === prev.deps[i])) return;
      prev?.cleanup?.();
      effects.set(slot, { deps, cleanup: run() });
    },
  };
  let scheduledToasts = 0;
  Object.assign(globalThis, {
    liveHooks,
    window: { location: { search: '' }, setInterval() {}, clearInterval() {}, setTimeout() { scheduledToasts += 1; } },
  });
  t.after(() => {
    effects.forEach(e => e.cleanup?.());
    for (const key of ['liveHooks', 'window', 'mountedSliceOpts']) Reflect.deleteProperty(globalThis, key);
  });
  const { useSliceLiveEffects } = await import('../../src/dev-hq/exec-slice/execSliceLiveEffects.ts');
  const values: Record<string, unknown> = {};
  const state = new Proxy<Record<string, unknown>>({
    canvasRef: { current: {} },
    ctrlRef: { current: null },
    pack: { tenant: { tenantId: 'first', brandName: 'HQ', githubRepo: '', probeUrl: '' } },
    liveOpsTasks: {},
    rehydrateStateRef: { current: null },
    tenantGenerationRef: { current: 0 },
    triggerAgentBrainThink,
    resetThinkingState() {},
  }, {
    get(obj, prop: string) {
      if (prop.startsWith('set')) return (v: unknown) => { values[prop] = typeof v === 'function' ? v(values[prop]) : v; };
      return obj[prop];
    },
  });
  function Page(publicViewMode: boolean, mooncrewMode: boolean) {
    index = 0;
    state.publicViewMode = publicViewMode;
    state.mooncrewMode = mooncrewMode;
    useSliceLiveEffects(state as unknown as Parameters<typeof useSliceLiveEffects>[0]);
  }
  Page(true, false);
  const opts = (globalThis as { mountedSliceOpts?: { onClickSpatialZone: (zone: string) => void } }).mountedSliceOpts!;
  assert.ok(opts);

  Page(false, false);
  opts.onClickSpatialZone('oled-wall');
  assert.equal(values.setRightDrawer, 'monitor');
  assert.equal(values.setSpatialToast, '실시간 프로젝트 모니터를 열었어요.');
  assert.equal(scheduledToasts, 1);

  delete values.setRightDrawer;
  delete values.setSpatialToast;
  Page(true, false);
  opts.onClickSpatialZone('oled-wall');
  assert.equal(values.setRightDrawer, undefined);
  assert.equal(values.setSpatialToast, undefined);
  assert.equal(scheduledToasts, 1);

  Page(false, true);
  opts.onClickSpatialZone('oled-wall');
  assert.equal(values.setRightDrawer, undefined);
  assert.equal(values.setSpatialToast, undefined);
  assert.equal(scheduledToasts, 1);
});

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
  assert.equal(values.setSpatialToast, '모니터를 열었어요.');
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

test('brain models/profiles reset per company and access change, replace instead of merge, and ignore stale responses', async t => {
  const rehydrateStateRef = { current: null };
  const tenantGenerationRef = { current: 0 };
  const refs: { current: unknown }[] = [];
  let index = 0;
  const effects = new Map<number, { deps: unknown[]; cleanup?: () => void }>();
  const intervals = new Map<number, () => void>();
  let nextTimerId = 1;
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
      const isBrainRead =
        deps.length === 3 &&
        typeof deps[0] === 'string' &&
        typeof deps[1] === 'boolean' &&
        typeof deps[2] === 'boolean';
      if (!isBrainRead && !deps.includes(rehydrateStateRef)) return;
      const slot = index++;
      const prev = effects.get(slot);
      if (prev && deps.every((v, i) => v === prev.deps[i])) return;
      prev?.cleanup?.();
      effects.set(slot, { deps, cleanup: run() });
    },
  };
  let openStreams = 0;
  class Source {
    constructor() { openStreams += 1; }
    close() { openStreams -= 1; }
    addEventListener() {}
  }
  Object.assign(globalThis, {
    liveHooks,
    EventSource: Source,
    window: {
      location: { search: '' },
      setInterval(fn: () => void, ms: number) {
        const id = nextTimerId++;
        if (ms === 30_000) intervals.set(id, fn);
        return id;
      },
      clearInterval(id: number) { intervals.delete(id); },
      setTimeout() {},
      clearTimeout() {},
    },
  });
  t.after(() => {
    effects.forEach(e => e.cleanup?.());
    for (const key of ['liveHooks', 'EventSource', 'window']) Reflect.deleteProperty(globalThis, key);
  });
  const { useSliceLiveEffects } = await import('../../src/dev-hq/exec-slice/execSliceLiveEffects.ts');
  const brainReads: Array<{ url: string; signal?: AbortSignal | null; resolve: (r: Response) => void }> = [];
  const workerReads: Array<{ url: string; signal?: AbortSignal | null; resolve: (r: Response) => void }> = [];
  const officeReads: string[] = [];
  const officeCredentials: Array<string | undefined> = [];
  t.mock.method(globalThis, 'fetch', (url: string, init?: RequestInit) => {
    if (/\/(state|live-probe|stream-ticket)$/.test(url)) {
      officeReads.push(url);
      officeCredentials.push(init?.credentials);
    }
    return new Promise<Response>(resolve => {
      if (url.endsWith('/agent-brains')) brainReads.push({ url, signal: init?.signal, resolve });
      else if (url.endsWith('/worker/status')) workerReads.push({ url, signal: init?.signal, resolve });
    });
  });

  const tenant = { tenantId: 'company-a', brandName: 'A', githubRepo: '', probeUrl: '' };
  const values: Record<string, unknown> = {};
  const resetThinkingCalls: boolean[] = [];
  const state = new Proxy<Record<string, unknown>>({
    pack: { tenant },
    ctrlRef: { current: null },
    liveOpsTasks: { activeTasks: [], recentCompletedTasks: [], loadError: false, lastCheckedIso: null },
    rehydrateStateRef,
    tenantGenerationRef,
    mooncrewMode: false,
    publicViewMode: false,
    resetThinkingState(clear = false) { resetThinkingCalls.push(Boolean(clear)); },
  }, {
    get(obj, prop: string) {
      if (prop.startsWith('set')) return (v: unknown) => { values[prop] = typeof v === 'function' ? v(values[prop]) : v; };
      return obj[prop];
    },
  });
  const flush = () => new Promise(resolve => setImmediate(resolve));
  function Page(tenantId: string, signedIn: boolean) {
    index = 0;
    tenant.tenantId = tenantId;
    state.chairmanAuthenticated = signedIn;
    useSliceLiveEffects(state as unknown as Parameters<typeof useSliceLiveEffects>[0]);
  }

  Page('company-a', true);
  assert.equal(brainReads.length, 1);
  assert.deepEqual(values.setBrainModels, []);
  assert.deepEqual(values.setAgentBrainProfiles, {});
  assert.equal(values.setWorkerStatus, null);
  brainReads[0].resolve(Response.json({
    ok: true,
    models: [{ id: 'model-a', label: 'Model A' }],
    profiles: {
      'exec-ceo': { agentId: 'exec-ceo', modelId: 'model-a', autonomyEnabled: true },
      'exec-aro': { agentId: 'exec-aro', modelId: 'model-a-aro', autonomyEnabled: false },
    },
    workerStatus: { online: true, hostLabel: 'worker-a', workerId: null, mode: 'auto', activeJobId: null, autoMergeEnabled: false, engines: {}, lastHeartbeatIso: null },
  }));
  await flush();
  assert.deepEqual(values.setBrainModels, [{ id: 'model-a', label: 'Model A' }]);
  assert.deepEqual(Object.keys(values.setAgentBrainProfiles as Record<string, unknown>).sort(), ['exec-aro', 'exec-ceo']);
  assert.equal((values.setWorkerStatus as unknown as { hostLabel: string }).hostLabel, 'worker-a');

  // Fire a worker-status poll for company A that stays in flight across the switch.
  for (const fn of intervals.values()) fn();
  assert.equal(workerReads.length, 1);

  // Switch to company B: A is cleared and aborted; B replaces rather than merges.
  Page('company-b', true);
  assert.equal(brainReads[0].signal?.aborted, true);
  assert.equal(workerReads[0].signal?.aborted, true);
  assert.deepEqual(values.setBrainModels, []);
  assert.deepEqual(values.setAgentBrainProfiles, {});
  assert.equal(values.setWorkerStatus, null);
  assert.equal(resetThinkingCalls.at(-1), true);
  assert.equal(brainReads.length, 2);

  workerReads[0].resolve(Response.json({
    ok: true,
    workerStatus: { online: true, hostLabel: 'late-worker-a', workerId: null, mode: 'auto', activeJobId: null, autoMergeEnabled: false, engines: {}, lastHeartbeatIso: null },
  }));
  await flush();
  assert.equal(values.setWorkerStatus, null);

  brainReads[1].resolve(Response.json({
    ok: true,
    models: [{ id: 'model-b', label: 'Model B' }],
    profiles: { 'exec-ceo': { agentId: 'exec-ceo', modelId: 'model-b', autonomyEnabled: true } },
  }));
  await flush();
  assert.deepEqual(values.setBrainModels, [{ id: 'model-b', label: 'Model B' }]);
  assert.deepEqual(values.setAgentBrainProfiles, {
    'exec-ceo': { agentId: 'exec-ceo', modelId: 'model-b', autonomyEnabled: true },
  });
  assert.equal(values.setWorkerStatus, null);

  // Failed read for company C leaves empty state instead of company B's models/profiles.
  Page('company-c', true);
  assert.deepEqual(values.setBrainModels, []);
  assert.deepEqual(values.setAgentBrainProfiles, {});
  brainReads[2].resolve(new Response(null, { status: 500 }));
  await flush();
  assert.deepEqual(values.setBrainModels, []);
  assert.deepEqual(values.setAgentBrainProfiles, {});
  assert.equal(values.setWorkerStatus, null);

  // Sign out of the same company: clears thinking banner/errors, resets brain state, aborts late answers.
  Page('company-c', false);
  assert.equal(resetThinkingCalls.at(-1), true);
  assert.deepEqual(values.setBrainModels, []);
  assert.deepEqual(values.setAgentBrainProfiles, {});
  assert.equal(values.setWorkerStatus, null);
  const signedOutRead = brainReads[3];
  Page('company-c', true);
  assert.equal(signedOutRead.signal?.aborted, true);
  signedOutRead.resolve(Response.json({
    ok: true,
    models: [{ id: 'late-model', label: 'Late' }],
    profiles: { 'exec-ceo': { agentId: 'exec-ceo', modelId: 'late-model', autonomyEnabled: true } },
  }));
  await flush();
  assert.deepEqual(values.setBrainModels, []);
  assert.deepEqual(values.setAgentBrainProfiles, {});

  // Public view: the operator's stream closes and nothing of theirs is read again.
  assert.equal(openStreams, 1);
  officeReads.length = 0;
  state.publicViewMode = true;
  Page('company-c', true);
  assert.equal(openStreams, 0);
  assert.deepEqual(officeReads, []);
  assert.equal(values.setOfficeStateRead, 'unread');
  assert.equal(values.setIntegrationsRead, 'unread');
  assert.deepEqual(values.setAllApprovals, []);
  state.publicViewMode = false;
  Page('company-c', true);
  assert.equal(openStreams, 1);
  assert.equal(officeReads.length, 2);

  // With a read link's token the public view reads with that token alone, not with the operator's cookie.
  Object.assign(window, { sessionStorage: { getItem: () => 'read-link-token', setItem() {} }, history: { replaceState() {} } });
  officeReads.length = 0;
  officeCredentials.length = 0;
  state.publicViewMode = true;
  Page('company-c', true);
  await flush();
  assert.deepEqual((officeReads as string[]).map(url => url.split('/').at(-1)).sort(), ['live-probe', 'state', 'stream-ticket']);
  assert.deepEqual(officeCredentials, ['omit', 'omit', 'omit']);
});

test('/api/dev-hq/state fills only our own board and is cleared on scope change', async t => {
  const brainAutoDisabledRef = { current: false };
  const refs: { current: unknown }[] = [];
  let index = 0;
  const effects = new Map<number, { deps: unknown[]; cleanup?: () => void }>();
  const intervals = new Map<number, () => void>();
  let nextTimerId = 1;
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
      const isTrackA = deps.includes(brainAutoDisabledRef);
      const isApplyPack = deps.length === 2 && deps[0] === pack && typeof deps[1] === 'string';
      if (!isTrackA && !isApplyPack) return;
      const slot = index++;
      const prev = effects.get(slot);
      if (prev && deps.every((v, i) => v === prev.deps[i])) return;
      prev?.cleanup?.();
      effects.set(slot, { deps, cleanup: run() });
    },
  };
  Object.assign(globalThis, {
    liveHooks,
    window: {
      location: { search: '' },
      setInterval(fn: () => void, ms: number) {
        const id = nextTimerId++;
        if (ms === 15_000) intervals.set(id, fn);
        return id;
      },
      clearInterval(id: number) { intervals.delete(id); },
      setTimeout() {},
      clearTimeout() {},
    },
  });
  t.after(() => {
    effects.forEach(e => e.cleanup?.());
    for (const key of ['liveHooks', 'window']) Reflect.deleteProperty(globalThis, key);
  });
  const { useSliceLiveEffects } = await import('../../src/dev-hq/exec-slice/execSliceLiveEffects.ts');
  const stateReads: Array<{ signal?: AbortSignal | null; resolve: (r: Response) => void }> = [];
  t.mock.method(globalThis, 'fetch', (url: string, init?: RequestInit) => {
    if (url === '/api/dev-hq/state') {
      return new Promise<Response>(resolve => stateReads.push({ signal: init?.signal, resolve }));
    }
    throw new Error(`Unexpected fetch: ${url}`);
  });

  const values: Record<string, unknown> = {};
  const setters: Record<string, (v: unknown) => void> = {};
  const makeSetter = (key: string) =>
    (setters[key] ??= (v: unknown) => { values[key] = typeof v === 'function' ? v(values[key]) : v; });
  const bridgeEvents: unknown[] = [];
  const chipClears: unknown[] = [];
  const appliedScopes: Array<string | undefined> = [];
  const ctrl = {
    handlePlatformBridgeEvent(ev: unknown) { bridgeEvents.push(ev); },
    setActorStatusChips(chips: Readonly<Record<string, unknown>>) { chipClears.push(chips); },
    applyOfficePack(_pack: unknown, scope?: string) { appliedScopes.push(scope); },
  };
  const emptyOps = { activeTasks: [], recentCompletedTasks: [], loadError: false, lastCheckedIso: null };
  const tenant = { tenantId: 'acme-ai-studio', brandName: 'ACME', githubRepo: '', probeUrl: '' };
  const pack = { tenant };
  const state = new Proxy<Record<string, unknown>>({
    pack,
    ctrlRef: { current: ctrl },
    liveOpsTasks: emptyOps,
    rehydrateStateRef: { current: null },
    tenantGenerationRef: { current: 0 },
    brainAutoDisabledRef,
    resetThinkingState() {},
  }, {
    get(obj, prop: string) {
      if (prop.startsWith('set')) return makeSetter(prop);
      return obj[prop];
    },
  });
  const flush = () => new Promise(resolve => setImmediate(resolve));
  function Page(opts: { tenantId: string; publicViewMode: boolean; mooncrewMode: boolean; signedIn: boolean }) {
    index = 0;
    tenant.tenantId = opts.tenantId;
    state.publicViewMode = opts.publicViewMode;
    state.mooncrewMode = opts.mooncrewMode;
    state.chairmanAuthenticated = opts.signedIn;
    useSliceLiveEffects(state as unknown as Parameters<typeof useSliceLiveEffects>[0]);
  }

  // Another company learns who is signed in, and applies nothing of our own board.
  Page({ tenantId: 'acme-ai-studio', publicViewMode: false, mooncrewMode: false, signedIn: true });
  assert.equal(stateReads.length, 1);
  stateReads[0].resolve(Response.json({
    chairmanAuthenticated: true,
    liveOperations: { activeTasks: [{ id: 't-x' }], activeSessions: [{ actorId: 'exec-cto', taskKo: '작업' }] },
  }));
  await flush();
  assert.equal(values.setChairmanAuthenticated, true);
  Page({ tenantId: 'invtry-hq', publicViewMode: true, mooncrewMode: false, signedIn: true });
  Page({ tenantId: 'invtry-hq', publicViewMode: false, mooncrewMode: true, signedIn: true });
  stateReads.length = 0;
  assert.equal(bridgeEvents.length, 0);
  assert.equal(values.setChairmanAuthenticated, false);
  assert.deepEqual(values.setLiveOpsTasks, emptyOps);
  assert.deepEqual(values.setLiveTelemetryChips, {});
  assert.deepEqual(appliedScopes, ['acme-ai-studio:operator', 'invtry-hq:public', 'mooncrew']);

  // Own board, not signed in: what the server leaves in for visitors is shown.
  Page({ tenantId: 'invtry-hq', publicViewMode: false, mooncrewMode: false, signedIn: false });
  assert.equal(stateReads.length, 1);
  assert.equal(appliedScopes.at(-1), 'invtry-hq:viewer');
  stateReads[0].resolve(Response.json({
    chairmanAuthenticated: false,
    liveOperations: { activeTasks: [], recentCompletedTasks: [], activeSessions: [], polledAt: '2026-12-26T00:00:00Z' },
  }));
  await flush();
  assert.equal(values.setChairmanAuthenticated, false);
  assert.equal(bridgeEvents.length, 0);
  assert.equal((values.setLiveOpsTasks as unknown as { lastCheckedIso: string }).lastCheckedIso, '2026-12-26T00:00:00Z');

  // Next poll discovers signed-in operator on invtry-hq and applies internal sessions/events.
  for (const fn of intervals.values()) fn();
  assert.equal(stateReads.length, 2);
  stateReads[1].resolve(Response.json({
    chairmanAuthenticated: true,
    liveOperations: {
      activeTasks: [{
        id: 't-op',
        source: 'AGENT_TASK',
        status: 'ACTIVE',
        outcome: null,
        evidence: 'self_reported',
        actorIds: ['exec-ceo'],
        titleKo: '운영 작업',
        titleEn: 'Ops',
        timestamp: '2026-12-26T00:00:00Z',
      }],
      recentCompletedTasks: [],
      activeSessions: [{ actorId: 'exec-cto', taskKo: '작업 중' }],
      polledAt: '2026-12-26T00:00:00Z',
    },
  }));
  await flush();
  assert.equal(values.setChairmanAuthenticated, true);
  assert.equal((values.setLiveOpsTasks as { activeTasks: unknown[] }).activeTasks.length, 1);
  assert.ok((values.setLiveTelemetryChips as Record<string, unknown>)['exec-cto']);
  assert.equal(bridgeEvents.length, 1);

  // A refusal is a sign-out.
  for (const fn of intervals.values()) fn();
  stateReads[2].resolve(new Response(null, { status: 401 }));
  await flush();
  assert.equal(values.setChairmanAuthenticated, false);
  assert.deepEqual(values.setLiveOpsTasks, emptyOps);
  stateReads.splice(2, 1);

  // Queue another poll, then enter public mode: request is aborted, applied state is cleared, late response ignored.
  for (const fn of intervals.values()) fn();
  const lateRead = stateReads[2];
  Page({ tenantId: 'invtry-hq', publicViewMode: true, mooncrewMode: false, signedIn: true });
  assert.equal(lateRead.signal?.aborted, true);
  assert.deepEqual(values.setLiveOpsTasks, emptyOps);
  assert.deepEqual(values.setLiveTelemetryChips, {});
  assert.deepEqual(chipClears.at(-1), {});
  assert.equal(appliedScopes.at(-1), 'invtry-hq:public');
  lateRead.resolve(Response.json({
    chairmanAuthenticated: true,
    liveOperations: { activeSessions: [{ actorId: 'exec-ceo', taskKo: 'late' }] },
  }));
  await flush();
  assert.equal(bridgeEvents.length, 1);
  assert.deepEqual(values.setLiveOpsTasks, emptyOps);
  assert.deepEqual(values.setLiveTelemetryChips, {});
});

test('returning from unauthenticated public preview resets headlineLoadingRef without overwriting real news', async t => {
  const rehydrateStateRef = { current: null };
  const tenantGenerationRef = { current: 0 };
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
    listeners = new Map<string, (msg: { data: string }) => void>();
    constructor() { streams.push(this); }
    close() {}
    addEventListener(name: string, fn: (msg: { data: string }) => void) { this.listeners.set(name, fn); }
    emit(name: string, payload: unknown) { this.listeners.get(name)?.({ data: JSON.stringify(payload) }); }
  }
  Object.assign(globalThis, {
    liveHooks,
    EventSource: Source,
    window: { location: { search: '' }, setInterval() {}, clearInterval() {}, setTimeout() {} },
  });
  t.after(() => {
    effects.forEach(e => e.cleanup?.());
    for (const key of ['liveHooks', 'EventSource', 'window']) Reflect.deleteProperty(globalThis, key);
  });
  const { useSliceLiveEffects } = await import('../../src/dev-hq/exec-slice/execSliceLiveEffects.ts');
  const probeReads: Array<(r: Response) => void> = [];
  t.mock.method(globalThis, 'fetch', (url: string) => {
    if (url.endsWith('/live-probe')) {
      return new Promise<Response>(resolve => probeReads.push(resolve));
    }
    return new Promise<Response>(() => {});
  });
  const tenant = { tenantId: 'company-a', brandName: 'HQ', githubRepo: '', probeUrl: '' };
  const values: Record<string, unknown> = {};
  const state = new Proxy<Record<string, unknown>>({
    pack: { tenant },
    ctrlRef: { current: null },
    liveOpsTasks: {},
    rehydrateStateRef,
    tenantGenerationRef,
    chairmanAuthenticated: true,
    mooncrewMode: false,
    publicViewMode: false,
    resetThinkingState() {},
  }, {
    get(obj, prop: string) {
      if (prop.startsWith('set')) return (v: unknown) => { values[prop] = typeof v === 'function' ? v(values[prop]) : v; };
      return obj[prop];
    },
  });
  const flush = async () => {
    await new Promise(resolve => setImmediate(resolve));
    await new Promise(resolve => setImmediate(resolve));
  };
  function Page(publicViewMode: boolean) {
    index = 0;
    state.publicViewMode = publicViewMode;
    useSliceLiveEffects(state as unknown as Parameters<typeof useSliceLiveEffects>[0]);
  }

  // Enter public preview with no token -> sign-in notice is set.
  Page(true);
  assert.equal(values.setLatestHeadline, '연동 상태를 읽지 못했어요. 의장 로그인 뒤에 보여요.');

  // Return to the same company authenticated -> resets to loading, then failure applies failure notice.
  Page(false);
  assert.equal(values.setLatestHeadline, '연동 상태를 읽는 중');
  probeReads.at(-1)!(new Response(null, { status: 500 }));
  await flush();
  assert.equal(values.setLatestHeadline, '연동 상태를 읽지 못했어요. 의장 로그인 뒤에 보여요.');

  // Return again, receive real news before failing probe settles -> real news is kept.
  Page(true);
  assert.equal(values.setLatestHeadline, '연동 상태를 읽지 못했어요. 의장 로그인 뒤에 보여요.');
  Page(false);
  assert.equal(values.setLatestHeadline, '연동 상태를 읽는 중');
  streams.at(-1)!.emit('office_event', { sourceApp: 'live', title: 'real news' });
  assert.equal(values.setLatestHeadline, '[live] real news');
  probeReads.at(-1)!(new Response(null, { status: 500 }));
  await flush();
  assert.equal(values.setLatestHeadline, '[live] real news');

  // Subsequent failed probe on the same authenticated screen does not overwrite real news.
  tenant.brandName = 'HQ 2';
  Page(false);
  probeReads.at(-1)!(new Response(null, { status: 500 }));
  await flush();
  assert.equal(values.setLatestHeadline, '[live] real news');
});

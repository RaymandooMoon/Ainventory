import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

// Run the actual state/stream effects with stable refs and React-style dependency changes.
const imports = registerHooks({
  load(url, context, next) {
    const stubs: Record<string, string> = {
      'execSuiteRenderer.ts': 'export function mountExecSuiteSlice() {}',
      'useDevLiveBoard.ts': 'export const useDevLiveBoard = () => ({ activity: {}, copy: {} })',
      'useMooncrewOfficeSource.ts': 'export function useMooncrewOfficeSource() {}',
      'execSliceShared.ts': 'export const AgentBrainModelOption = {}, AgentBrainProfileState = {}, WorkerStatusState = {}, createTenantDefaultIntegrations = () => ({}), formatLiveWeatherBadge = null, resolveSliceWeather = null',
    };
    const source = url.endsWith('/react/index.js')
      ? 'export default {}; export const { useEffect, useCallback, useRef } = globalThis.liveHooks'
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
    pack: { tenant }, ctrlRef: {}, liveOpsTasks: {}, rehydrateStateRef, tenantGenerationRef: { current: 0 },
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
  Object.assign(values, { setCommandInput: 'draft', setGlobalCommandInput: 'goal', setLatestHeadline: 'old', setSyncNotice: 'old' });
  Object.assign(tenant, { brandName: 'new', githubRepo: 'repo', probeUrl: 'new' });
  Page(false);
  assert.equal(values.setCommandInput, 'draft');
  assert.equal(values.setGlobalCommandInput, 'goal');
  tenant.tenantId = 'second';
  Page(false);
  assert.equal(values.setCommandInput, '');
  assert.equal(values.setGlobalCommandInput, '');
  assert.equal(values.setLatestHeadline, '연동 상태를 읽는 중');
  assert.equal(values.setSyncNotice, null);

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

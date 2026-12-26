import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

const imports = registerHooks({
  load(url, context, next) {
    const stubs: Record<string, string> = {
      'execSliceShared.ts':
        'export const DEFAULT_BRAIN_MODELS = [], DEFAULT_BRAIN_PROFILES = {}, STUDIO_PREVIEW_STORAGE_KEY = "studio", createTenantDefaultIntegrations = () => ({});',
    };
    const source = url.endsWith('/react/index.js')
      ? 'export default {}; ' +
        ['useState', 'useEffect', 'useCallback', 'useMemo', 'useRef']
          .map((h) => `export const ${h} = (...a) => globalThis.coreHooks.${h}(...a);`)
          .join(' ')
      : /\.(css|tsx)$/.test(url)
        ? ''
        : stubs[url.split('/').at(-1)!];
    return source === undefined ? next(url, context) : { format: 'module', source, shortCircuit: true };
  },
});

test('signing out of the same company clears brain banner/error and ignores late think/update responses', async (t) => {
  const states: unknown[] = [];
  const refs: { current: unknown }[] = [];
  const callbacks: Map<number, { deps: unknown[]; fn: Function }> = new Map();
  const effects: Map<number, { deps: unknown[]; cleanup?: () => void }> = new Map();
  let index = 0;

  const coreHooks = {
    useState(init: unknown) {
      const slot = index++;
      if (!(slot in states)) states[slot] = typeof init === 'function' ? (init as () => unknown)() : init;
      const setState = (next: unknown) => {
        states[slot] = typeof next === 'function' ? (next as (prev: unknown) => unknown)(states[slot]) : next;
      };
      return [states[slot], setState];
    },
    useRef(init: unknown) {
      return (refs[index++] ??= { current: init });
    },
    useMemo(fn: () => unknown) {
      index++;
      return fn();
    },
    useCallback(fn: Function, deps: unknown[]) {
      const slot = index++;
      const prev = callbacks.get(slot);
      if (!prev || deps.some((v, i) => v !== prev.deps[i])) {
        callbacks.set(slot, { deps, fn });
      }
      return callbacks.get(slot)!.fn;
    },
    useEffect(run: () => (() => void) | undefined, deps: unknown[]) {
      const isSignOutEffect =
        deps.length === 2 && typeof deps[0] === 'boolean' && typeof deps[1] === 'function';
      if (!isSignOutEffect) return;
      const slot = index++;
      const prev = effects.get(slot);
      if (prev && deps.every((v, i) => v === prev.deps[i])) return;
      prev?.cleanup?.();
      effects.set(slot, { deps, cleanup: run() });
    },
  };

  Object.assign(globalThis, {
    coreHooks,
    document: { title: '' },
    window: {
      location: { search: '' },
      innerWidth: 1280,
      localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      addEventListener() {},
      removeEventListener() {},
      setTimeout() {},
      clearTimeout() {},
    },
  });
  t.after(() => {
    effects.forEach((e) => e.cleanup?.());
    for (const key of ['coreHooks', 'document', 'window']) Reflect.deleteProperty(globalThis, key);
  });

  const { useSliceCoreState } = await import('../../src/dev-hq/exec-slice/execSliceCoreState.ts').finally(() =>
    imports.deregister(),
  );
  const thinkResponses: Array<(r: Response) => void> = [];
  const updateResponses: Array<(r: Response) => void> = [];
  t.mock.method(globalThis, 'fetch', (url: string) => {
    return new Promise<Response>((resolve) => {
      if (url.endsWith('/think')) thinkResponses.push(resolve);
      else if (url.includes('/agent-brains/')) updateResponses.push(resolve);
    });
  });

  const useRender = () => {
    index = 0;
    return useSliceCoreState();
  };
  const flush = () => new Promise((resolve) => setImmediate(resolve));

  let core = useRender();
  core.ctrlRef.current = {
    getSnapshot: () => ({
      actors: [
        {
          id: 'exec-ceo',
          nickname: 'Anchor',
          roleBadge: 'CEO',
          roomId: 'exec-suite',
          activity: 'SEATED',
          u: 0.5,
          v: 0.5,
          workIntensity: 50,
          caffeineNeed: 20,
          fatigue: 10,
          deskState: 'clean',
          hasCoffeeOnDesk: false,
        },
      ],
    }),
    setThinkingAgent() {},
    applyAgentBrainDecision() {},
  } as unknown as typeof core.ctrlRef.current;

  core.setChairmanAuthenticated(true);
  core = useRender();

  const firstThink = core.triggerAgentBrainThink('exec-ceo');
  thinkResponses[0](
    Response.json({
      ok: true,
      modelId: 'gemini-4-hydrogen',
      decision: { action: 'WORK_FOCUS', thought: 'session one thought', nextThinkSec: 20 },
    }),
  );
  await firstThink;
  core = useRender();
  assert.match(core.lastBrainBanner, /session one thought/);

  const firstUpdate = core.handleUpdateAgentBrain('exec-ceo', { modelId: 'claude:sonnet' });
  updateResponses[0](new Response(null, { status: 500 }));
  await firstUpdate;
  core = useRender();
  assert.ok(core.brainErrorByAgent['exec-ceo']);

  // Keep a think and an update in flight across sign-out of the same company.
  const lateThink = core.triggerAgentBrainThink('exec-ceo');
  const lateUpdate = core.handleUpdateAgentBrain('exec-ceo', { modelId: 'claude:opus' });
  core = useRender();
  assert.equal(core.brainThinkingAgentId, 'exec-ceo');

  core.setChairmanAuthenticated(false);
  useRender();
  core = useRender();
  assert.equal(core.lastBrainBanner, '');
  assert.deepEqual(core.brainErrorByAgent, {});
  assert.equal(core.brainThinkingAgentId, null);

  thinkResponses[1](
    Response.json({
      ok: true,
      modelId: 'gemini-4-hydrogen',
      decision: { action: 'WORK_FOCUS', thought: 'late thought', nextThinkSec: 20 },
    }),
  );
  updateResponses[1](new Response(null, { status: 500 }));
  await Promise.all([lateThink, lateUpdate]);
  await flush();
  core = useRender();
  assert.equal(core.lastBrainBanner, '');
  assert.deepEqual(core.brainErrorByAgent, {});
  assert.equal(core.brainThinkingAgentId, null);
});

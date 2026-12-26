import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  REDUCED_MOTION_QUERY,
  createMotionLoopGate,
  prefersReducedMotion,
  subscribeReducedMotion,
} from '../../src/utils/reducedMotion.ts';
import {
  PANE_MASK_ATTRIBUTE_FILTER,
  createPaneMaskWatcher,
} from '../../src/utils/weatherParticleLayout.ts';

function createFakeMatchMedia(initial: boolean) {
  let matches = initial;
  const listeners = new Set<(ev: { matches: boolean }) => void>();
  let addCount = 0;
  let removeCount = 0;
  let lastQuery = '';
  return {
    host: {
      matchMedia(query: string) {
        lastQuery = query;
        return {
          get matches() {
            return matches;
          },
          addEventListener(type: 'change', fn: (ev: { matches: boolean }) => void) {
            if (type === 'change') {
              addCount += 1;
              listeners.add(fn);
            }
          },
          removeEventListener(type: 'change', fn: (ev: { matches: boolean }) => void) {
            if (type === 'change') {
              removeCount += 1;
              listeners.delete(fn);
            }
          },
        };
      },
    },
    emit(next: boolean) {
      matches = next;
      for (const fn of Array.from(listeners)) {
        fn({ matches: next });
      }
    },
    stats() {
      return {
        lastQuery,
        activeListeners: listeners.size,
        addCount,
        removeCount,
      };
    },
  };
}

test('prefersReducedMotion and subscribeReducedMotion handle missing matchMedia and unsubscribe cleanly', () => {
  assert.equal(prefersReducedMotion(null), false);
  assert.equal(prefersReducedMotion({}), false);
  const noopUnsub = subscribeReducedMotion(() => {}, {});
  assert.doesNotThrow(() => noopUnsub());

  const fake = createFakeMatchMedia(true);
  assert.equal(prefersReducedMotion(fake.host), true);
  assert.equal(fake.stats().lastQuery, REDUCED_MOTION_QUERY);

  const seen: boolean[] = [];
  const unsub = subscribeReducedMotion((m) => seen.push(m), fake.host);
  fake.emit(false);
  fake.emit(true);
  assert.deepEqual(seen, [false, true]);
  assert.equal(fake.stats().activeListeners, 1);

  unsub();
  fake.emit(false);
  assert.deepEqual(seen, [false, true]);
  assert.equal(fake.stats().activeListeners, 0);
  assert.equal(fake.stats().removeCount, 1);
});

test('createMotionLoopGate handles reduced motion on/off/on with at most one loop, including hidden/offscreen transitions', () => {
  const fake = createFakeMatchMedia(true);
  let hidden = false;
  let onScreen = true;
  let stillDraws = 0;
  let loopStarts = 0;
  let loopStops = 0;
  let activeLoops = 0;

  const gate = createMotionLoopGate({
    isReduced: prefersReducedMotion(fake.host),
    canAnimate: () => !hidden && onScreen,
    drawStill: () => {
      stillDraws += 1;
    },
    startLoop: () => {
      loopStarts += 1;
      activeLoops += 1;
      assert.equal(activeLoops, 1, 'must never run two animation loops at once');
    },
    stopLoop: () => {
      if (activeLoops > 0) {
        loopStops += 1;
        activeLoops = 0;
      }
    },
  });
  const unsub = subscribeReducedMotion((m) => gate.setReduced(m), fake.host);

  // Initial mount under reduced motion: one still frame, zero loops.
  gate.sync({ drawIfReduced: true });
  assert.equal(stillDraws, 1);
  assert.equal(activeLoops, 0);

  // Prop or resize repaint while reduced motion is on: repaints one still frame, still zero loops.
  gate.sync({ drawIfReduced: true });
  assert.equal(stillDraws, 2);
  assert.equal(activeLoops, 0);

  // on -> off -> on leaves zero loops and draws one still frame on switch back on.
  fake.emit(false);
  assert.equal(activeLoops, 1);
  assert.equal(loopStarts, 1);

  // Repeated sync while already running never starts a second loop.
  gate.sync();
  assert.equal(loopStarts, 1);
  assert.equal(activeLoops, 1);

  fake.emit(true);
  assert.equal(activeLoops, 0);
  assert.equal(loopStops, 1);
  assert.equal(stillDraws, 3);

  // Tab hidden while switching off: stays paused until unhidden, then starts exactly one loop.
  hidden = true;
  fake.emit(false);
  assert.equal(activeLoops, 0);
  hidden = false;
  gate.sync();
  assert.equal(activeLoops, 1);
  assert.equal(loopStarts, 2);

  // Off screen then reduced motion toggled on/off then back on screen: starts exactly one loop.
  onScreen = false;
  gate.sync();
  assert.equal(activeLoops, 0);
  fake.emit(true);
  assert.equal(activeLoops, 0);
  assert.equal(stillDraws, 4);
  fake.emit(false);
  assert.equal(activeLoops, 0);
  onScreen = true;
  gate.sync();
  assert.equal(activeLoops, 1);
  assert.equal(loopStarts, 3);

  unsub();
  gate.dispose();
  assert.equal(activeLoops, 0);
  assert.equal(fake.stats().activeListeners, 0);
});

test('createPaneMaskWatcher marks only the mutated, resized, or transitioned pane dirty and disconnects on unregister', () => {
  type FakeRecord = { target: Node | null };
  const createdMos: Array<{
    target: Node | null;
    options: MutationObserverInit | null;
    disconnected: boolean;
    fire: (records: FakeRecord[]) => void;
  }> = [];
  class FakeMutationObserver {
    private readonly cb: (records: FakeRecord[]) => void;
    public rec = {
      target: null as Node | null,
      options: null as MutationObserverInit | null,
      disconnected: false,
      fire: (records: FakeRecord[]) => this.cb(records),
    };
    constructor(cb: (records: FakeRecord[]) => void) {
      this.cb = cb;
      createdMos.push(this.rec);
    }
    observe(target: Node, options: MutationObserverInit) {
      this.rec.target = target;
      this.rec.options = options;
    }
    disconnect() {
      this.rec.disconnected = true;
    }
  }

  const resizeState: { cb: ((entries: Array<{ target: Element }>) => void) | null } = {
    cb: null,
  };
  const observedResize = new Set<Element>();
  let resizeDisconnected = false;
  class FakeResizeObserver {
    constructor(cb: (entries: Array<{ target: Element }>) => void) {
      resizeState.cb = cb;
    }
    observe(target: Element) {
      observedResize.add(target);
    }
    unobserve(target: Element) {
      observedResize.delete(target);
    }
    disconnect() {
      resizeDisconnected = true;
      observedResize.clear();
    }
  }

  function makeFakePane(id: string) {
    const listeners = new Map<string, Set<() => void>>();
    return {
      id,
      nodeType: 1,
      addEventListener(type: string, fn: () => void) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      },
      removeEventListener(type: string, fn: () => void) {
        listeners.get(type)?.delete(fn);
      },
      emit(type: string) {
        for (const fn of listeners.get(type) ?? []) fn();
      },
      listenerCount(type: string) {
        return listeners.get(type)?.size ?? 0;
      },
      closest() {
        return null;
      },
    };
  }

  const paneA = makeFakePane('A');
  const paneB = makeFakePane('B');
  const childOfA = { nodeType: 1, closest: () => null };
  const decoratorNode = { nodeType: 1, closest: (sel: string) => (sel === '.wg-decorator' ? {} : null) };
  const dirtyCalls: string[] = [];

  const watcher = createPaneMaskWatcher({
    MutationObserverCtor: FakeMutationObserver,
    ResizeObserverCtor: FakeResizeObserver,
    onDirty: (pane) => dirtyCalls.push((pane as unknown as { id: string }).id),
  });

  watcher.register(paneA as unknown as HTMLElement);
  watcher.register(paneB as unknown as HTMLElement);

  assert.equal(createdMos.length, 2);
  assert.deepEqual(createdMos[0].options, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: [...PANE_MASK_ATTRIBUTE_FILTER],
  });
  assert.deepEqual([...PANE_MASK_ATTRIBUTE_FILTER], ['class', 'style', 'hidden', 'aria-selected']);

  // Clear initial registration dirty flags.
  assert.equal(watcher.consumeDirty(paneA as unknown as HTMLElement), true);
  assert.equal(watcher.consumeDirty(paneB as unknown as HTMLElement), true);
  assert.equal(watcher.consumeDirty(paneA as unknown as HTMLElement), false);

  // Child mutation inside pane A marks only pane A dirty.
  createdMos[0].fire([{ target: childOfA as unknown as Node }]);
  assert.equal(watcher.isDirty(paneA as unknown as HTMLElement), true);
  assert.equal(watcher.isDirty(paneB as unknown as HTMLElement), false);

  // Internal .wg-decorator mutation is ignored.
  assert.equal(watcher.consumeDirty(paneA as unknown as HTMLElement), true);
  createdMos[0].fire([{ target: decoratorNode as unknown as Node }]);
  assert.equal(watcher.isDirty(paneA as unknown as HTMLElement), false);

  // Resize on pane B marks only pane B dirty.
  resizeState.cb?.([{ target: paneB as unknown as Element }]);
  assert.equal(watcher.isDirty(paneA as unknown as HTMLElement), false);
  assert.equal(watcher.isDirty(paneB as unknown as HTMLElement), true);
  assert.equal(watcher.consumeDirty(paneB as unknown as HTMLElement), true);

  // transitionend on pane A marks only pane A dirty.
  paneA.emit('transitionend');
  assert.equal(watcher.isDirty(paneA as unknown as HTMLElement), true);
  assert.equal(watcher.isDirty(paneB as unknown as HTMLElement), false);

  // Labels that scroll inside pane A mark only pane A dirty.
  watcher.consumeDirty(paneA as unknown as HTMLElement);
  paneA.emit('scroll');
  assert.equal(watcher.isDirty(paneA as unknown as HTMLElement), true);
  assert.equal(watcher.isDirty(paneB as unknown as HTMLElement), false);

  // Unregistering pane A disconnects its MutationObserver, ResizeObserver target, and transitionend listener.
  watcher.unregister(paneA as unknown as HTMLElement);
  assert.equal(createdMos[0].disconnected, true);
  assert.equal(createdMos[1].disconnected, false);
  assert.equal(observedResize.has(paneA as unknown as Element), false);
  assert.equal(observedResize.has(paneB as unknown as Element), true);
  assert.equal(paneA.listenerCount('transitionend'), 0);
  assert.equal(paneA.listenerCount('scroll'), 0);
  assert.equal(watcher.isDirty(paneA as unknown as HTMLElement), false);

  watcher.disconnect();
  assert.equal(createdMos[1].disconnected, true);
  assert.equal(resizeDisconnected, true);
  assert.equal(paneB.listenerCount('transitionend'), 0);
  assert.ok(dirtyCalls.length > 0);
});

test('all three weather layers subscribe to reduced-motion changes and glass overlays use per-pane mask watchers', () => {
  const root = process.cwd();
  for (const rel of [
    'src/components/WeatherCanvasOverlay.tsx',
    'src/components/three/StudioThreeStageLayer.tsx',
    'src/components/weather/WeatherGlassScissorOverlay.tsx',
  ]) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.match(src, /subscribeReducedMotion\(/, `${rel} must call subscribeReducedMotion`);
  }
  for (const rel of [
    'src/components/weather/WeatherGlassScissorOverlay.tsx',
    'src/components/ui/WeatherGlassDecorator.tsx',
  ]) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.match(src, /createPaneMaskWatcher\(/, `${rel} must call createPaneMaskWatcher`);
  }
});

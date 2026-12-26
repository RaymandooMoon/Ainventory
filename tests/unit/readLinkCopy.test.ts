import assert from 'node:assert/strict';
import { it } from 'node:test';
import {
  READ_LINK_COPIED_LABEL,
  READ_LINK_DEFAULT_LABEL,
  READ_LINK_FAILED_LABEL,
  createReadLinkCopyController,
} from '../../src/dev-hq/exec-slice/readLinkCopy.ts';

function makeFakeTimers() {
  let nextId = 1;
  const active = new Map<number, () => void>();
  return {
    active,
    setTimeoutImpl(cb: () => void) {
      const id = nextId++;
      active.set(id, cb);
      return id;
    },
    clearTimeoutImpl(id: number) {
      active.delete(id);
    },
    flushAll() {
      for (const [id, cb] of [...active.entries()]) {
        active.delete(id);
        cb();
      }
    },
  };
}

it('rapid double-clicks cancel the prior timer and always restore the constant default label', async () => {
  const timers = makeFakeTimers();
  const labels: string[] = [];
  let failNext = false;
  const controller = createReadLinkCopyController({
    fetchImpl: async () => Response.json({ url: 'https://example.invalid/?token=abc' }),
    writeText: async () => {
      if (failNext) throw new Error('denied');
    },
    setTimeoutImpl: timers.setTimeoutImpl,
    clearTimeoutImpl: timers.clearTimeoutImpl,
    onLabel: (label) => labels.push(label),
  });

  assert.equal(await controller.copy('invtry-hq'), true);
  assert.equal(labels.at(-1), READ_LINK_COPIED_LABEL);
  assert.equal(timers.active.size, 1);

  failNext = true;
  assert.equal(await controller.copy('invtry-hq'), false);
  assert.equal(labels.at(-1), READ_LINK_FAILED_LABEL);
  assert.equal(timers.active.size, 1);

  timers.flushAll();
  assert.equal(labels.at(-1), READ_LINK_DEFAULT_LABEL);
  assert.equal(timers.active.size, 0);
});

it('ignores superseded async copy results and clears timers on dispose', async () => {
  const timers = makeFakeTimers();
  const labels: string[] = [];
  const resolvers: Array<(r: Response) => void> = [];
  const controller = createReadLinkCopyController({
    fetchImpl: () => new Promise<Response>((resolve) => resolvers.push(resolve)),
    writeText: async () => {},
    setTimeoutImpl: timers.setTimeoutImpl,
    clearTimeoutImpl: timers.clearTimeoutImpl,
    onLabel: (label) => labels.push(label),
  });

  const first = controller.copy('first');
  const second = controller.copy('second');
  resolvers[1](Response.json({ url: 'https://example.invalid/second' }));
  await second;
  assert.equal(labels.at(-1), READ_LINK_COPIED_LABEL);

  resolvers[0](new Response(null, { status: 500 }));
  await first;
  assert.equal(labels.at(-1), READ_LINK_COPIED_LABEL);

  controller.dispose();
  assert.equal(timers.active.size, 0);
  const third = controller.copy('third');
  controller.dispose();
  resolvers[2](Response.json({ url: 'https://example.invalid/third' }));
  await third;
  assert.deepEqual(labels, [READ_LINK_COPIED_LABEL]);
});

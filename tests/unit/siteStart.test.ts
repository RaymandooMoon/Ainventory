import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { it } from 'node:test';
import type { WebGLRenderer } from 'three';
import { waitForBasePrograms } from '../../src/utils/programReadiness.ts';
import { importSceneChunk } from '../../src/utils/lazyWithChunkRetry.ts';
import { createStartLog, debugStartEnabled } from '../../src/site/startLog.ts';
import { snowWaitReason, runSnowGroups } from '../../src/site/snow/snowStart.ts';

it('keeps the daily intro in 2D and rechecks every gate before swapping', () => {
  const ready = {
    baseFrame: 2300, reduced: false, lowEnd: false, hero: true, obscured: false,
    hidden: false, busy: false, first2d: true,
  };
  assert.equal(snowWaitReason({ ...ready, first2d: false }, 100), '2D');
  assert.equal(snowWaitReason({ ...ready, baseFrame: null }, 20000), 'base');
  assert.equal(snowWaitReason(ready, 3799), 'base');
  assert.equal(snowWaitReason(ready, 3800), '');
  for (const condition of ['reduced', 'lowEnd', 'obscured', 'hidden', 'busy', 'hero']) {
    assert.ok(snowWaitReason({ ...ready, [condition]: condition !== 'hero' }, 4000));
  }
});

it('stops at the first or total snow compile deadline even if a group never resolves', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const pending = () => new Promise<void>(() => {});
  const signal = new AbortController().signal;
  const first = runSnowGroups([pending], signal);
  let timedOut = false;
  void first.catch(() => { timedOut = true; });
  t.mock.timers.tick(7999);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(timedOut, false);
  t.mock.timers.tick(1);
  await assert.rejects(first, /compile over budget/);
  let calls = 0;
  const total = runSnowGroups([async () => { calls++; now = 7000; }, pending, async () => { calls++; }], signal);
  await new Promise<void>(resolve => setImmediate(resolve));
  t.mock.timers.tick(20);
  await new Promise<void>(resolve => setImmediate(resolve));
  timedOut = false;
  void total.catch(() => { timedOut = true; });
  t.mock.timers.tick(37999);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(timedOut, false);
  t.mock.timers.tick(1);
  await assert.rejects(total, /compile over budget/);
  assert.equal(calls, 1);
});

it('records navigation-relative marks once, only for debug, and replaces stale reasons', () => {
  assert.ok(debugStartEnabled('?debug=1'));
  assert.ok(debugStartEnabled('?debug3d=1'));
  assert.ok(!debugStartEnabled('?debug=0'));
  const off = createStartLog(false);
  off.mark('paint', 10);
  assert.equal(off.format(), '');
  const log = createStartLog(true);
  log.mark('paint', 100.6);
  log.mark('paint', 180);
  log.mark('snow2D', 520);
  log.reason('snow', 'page hidden');
  assert.match(log.format(), /page hidden/);
  log.reason('snow', 'context lost');
  assert.match(log.format(), /paint 101.*snow2D 520/);
  assert.match(log.format(), /context lost/);
  assert.doesNotMatch(log.format(), /180|page hidden/);
});

it('ignores a stranded base pass at 6s, then waits only for GPU completion before checking link status', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let complete = false;
  const queries: number[] = [];
  const renderer = {
    info: { programs: [{ program: {} }] },
    getContext: () => ({
      LINK_STATUS: 2,
      isContextLost: () => false,
      getExtension: () => ({ COMPLETION_STATUS_KHR: 1 }),
      getProgramParameter(_: unknown, key: number) {
        queries.push(key);
        return complete;
      },
    }),
  } as unknown as WebGLRenderer;
  const ready = waitForBasePrograms(renderer, [new Promise(() => {})], performance.now(), () => false);
  t.mock.timers.tick(5800);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(queries.length, 0);
  t.mock.timers.tick(200);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual(queries, [1]);
  complete = true;
  t.mock.timers.tick(16);
  await ready;
  assert.deepEqual(queries, [1, 1, 2]);
});

it('retries a broken scene import exactly once after one second', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let calls = 0;
  const chunk = importSceneChunk(async () => {
    calls++;
    throw new Error('chunk failed');
  });
  await new Promise<void>(resolve => setImmediate(resolve));
  t.mock.timers.tick(999);
  assert.equal(calls, 1);
  t.mock.timers.tick(1);
  await assert.rejects(chunk, /chunk failed/);
  assert.equal(calls, 2);
});

it('wraps every weather texture on the homepage so none becomes the largest contentful paint', () => {
  const read = (file: string) => readFileSync(new URL(`../../src/${file}`, import.meta.url), 'utf8');
  const names = [...read('styles/weatherGlassSurface.css').matchAll(/^\s*--wg-([a-z-]+-svg(?:-dark|-light)?):/gm)]
    .map(match => match[1]);
  const site = read('site/styles/tokensAndShell.css');
  assert.ok(names.length >= 9);
  for (const name of names) {
    assert.ok(site.includes(`--site-${name}: var(--wg-${name});`), name);
    assert.ok(site.includes(
      `--wg-${name}: -webkit-cross-fade(var(--site-${name}), var(--site-${name}), 100%);`
    ), name);
  }
});

it('hides the full-screen weather canvas whenever its WebGL context is gone', () => {
  const overlay = readFileSync(
    new URL('../../src/components/ui/WeatherGlassThreeOverlay.tsx', import.meta.url), 'utf8'
  );
  assert.match(overlay, /bootGl\.isContextLost\(\) \|\| isSoftwareWebGlContext\(bootGl\)\) \{\s*hideDeadCanvas\(canvas, true\);/);
  assert.match(overlay, /const onContextLost = [^}]*hideDeadCanvas\(canvas, true\);/);
  assert.match(overlay, /const onContextRestored = [^}]*hideDeadCanvas\(canvas, false\);/);
});

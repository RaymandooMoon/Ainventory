import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { computeOutfitComboId, synthesizeProgressiveMultiAngleVton } from '../../src/services/vton2DService.ts';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const request = (signal: AbortSignal) => ({
  slots: { tops: { id: 7, name: 'Shirt', category: '상의', imageUrl: 'data:image/png;base64,AA==' } },
  avatarSpec: { dominantHand: 'left' },
  handedness: 'left',
  styleMode: 'stylized_isometric',
  forceRefresh: true,
  signal,
});

test('a run that is stopped before its request left never says that it was sent', async () => {
  const controller = new AbortController();
  const urls: string[] = [];
  let sent = 0;
  globalThis.fetch = (async (url: string | URL | Request) => {
    urls.push(String(url));
    controller.abort();
    return Response.json({ ok: true });
  }) as typeof fetch;
  const outcome = await synthesizeProgressiveMultiAngleVton(request(controller.signal) as never, {
    onRequestSent: () => { sent += 1; },
  });
  assert.equal(outcome.reason, 'aborted');
  assert.equal(sent, 0);
  assert.ok(urls.every((url) => !url.includes('/vton/')));
});

test('the ask is used up once, right before the request leaves', async () => {
  const order: string[] = [];
  globalThis.fetch = (async (url: string | URL | Request) => {
    if (String(url).includes('/vton/synthesize')) order.push('request');
    return Response.json({ ok: false, reason: 'x' });
  }) as typeof fetch;
  await synthesizeProgressiveMultiAngleVton(request(new AbortController().signal) as never, {
    onRequestSent: () => { order.push('sent'); },
  });
  assert.deepEqual(order, ['sent', 'request']);
});

test('a bag in the other hand is another outfit id, but the same clothes', () => {
  const bag = { id: 9, name: 'Brief bag', category: '가방', subcategory: 'briefcase' };
  const slots = { tops: { id: 7, name: 'Shirt', category: '상의' }, accessory: bag };
  const id = (hand: string, worn: object = slots) => computeOutfitComboId(worn as never, hand).outfitComboId;
  assert.notEqual(id('left'), id('right'));
  assert.notEqual(id('right', { tops: slots.tops }), id('right'));
});

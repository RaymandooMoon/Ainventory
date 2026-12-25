import assert from 'node:assert/strict';
import { statSync } from 'node:fs';
import * as nodeTest from 'node:test';

const vitest: string = 'vitest';
const { describe, it }: typeof nodeTest = process.env.VITEST ? await import(vitest) : nodeTest;

describe('Dev HQ golden hour and edge-cleaned assets', () => {
  for (const path of [
    'boardroom-slice/boardroom-golden-closed.webp',
    'furniture/pixel/boardroom-cap-left.webp',
    'furniture/pixel/desk-carbon-sw.webp',
    'furniture/pixel/boardroom-leaf-mid.webp',
    'props/clay/headphones.webp',
    'props/pixel/office-chair-back.webp',
    'sprites/pixel/conduit-walk-handsfree.webp',
  ]) {
    it(`ships a non-empty ${path}`, () => {
      const file = statSync(new URL(`../../public/assets/dev-hq/${path}`, import.meta.url));
      assert.ok(file.isFile() && file.size > 0);
    });
  }
});

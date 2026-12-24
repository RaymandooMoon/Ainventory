import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const root = new URL('../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');

describe('public pages keep visitor IP addresses on our own servers', () => {
  for (const page of ['site/index.html', 'site/public/ir/index.html']) {
    it(`${page} loads no stylesheet, script or font from an outside host`, () => {
      const tags = read(page).match(/<(?:script|link)\b[^>]*>/g) ?? [];
      const outside = tags.filter(
        (tag) =>
          /(?:src|href)="https?:\/\/(?!(?:www\.)?ainvtry\.com)/.test(tag) &&
          /<script|rel="(?:stylesheet|preconnect|preload|dns-prefetch)"/.test(tag)
      );
      assert.deepEqual(outside, []);
    });
  }

  it('serves every font file the stylesheet names', () => {
    const css = read('site/public/assets/fonts/pretendard/pretendard.css');
    const files = [...css.matchAll(/url\(([^)]+)\)/g)].map((match) => match[1]);
    assert.ok(files.length > 50);
    for (const file of files) {
      assert.match(file, /^\.\/[\w.-]+\.woff2$/);
      assert.ok(existsSync(new URL(`site/public/assets/fonts/pretendard/${file.slice(2)}`, root)), file);
    }
  });
});

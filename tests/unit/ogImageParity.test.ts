import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const PAGES = [
  'index.html',
  'site/app/index.html',
  'site/index.html',
  'site/public/overview/index.html',
];

function readMetaContent(html: string, key: string): string {
  const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(
    `<meta\\b(?=[^>]*\\b(?:property|name)="${escapedKey}")(?=[^>]*\\bcontent="([^"]+)")[^>]*>`,
    'i'
  );
  const match = html.match(pattern);
  assert.ok(match, `Missing meta tag for ${key}`);
  return match[1];
}

describe('Shared link preview image', () => {
  it('points root app, homepage, and /overview/ to the same 1200x630 PNG in site/public', () => {
    const urls = PAGES.map((rel) => {
      const html = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      const ogImage = readMetaContent(html, 'og:image');
      const twitterImage = readMetaContent(html, 'twitter:image');
      assert.equal(twitterImage, ogImage, `${rel} twitter:image must match og:image`);
      return ogImage;
    });

    const [sharedUrl] = urls;
    for (let i = 1; i < PAGES.length; i++) {
      assert.equal(urls[i], sharedUrl, `${PAGES[i]} must share the same preview image as ${PAGES[0]}`);
    }

    const parsed = new URL(sharedUrl);
    assert.equal(parsed.origin, 'https://ainvtry.com');

    const imagePath = path.join(ROOT, 'site', 'public', ...parsed.pathname.replace(/^\/+/, '').split('/'));
    assert.ok(fs.existsSync(imagePath), `Missing preview image: ${imagePath}`);

    const png = fs.readFileSync(imagePath);
    assert.ok(png.length >= 24, `${imagePath} is too small to contain a PNG header`);
    assert.equal(png.toString('hex', 0, 8), '89504e470d0a1a0a');
    assert.equal(png.toString('ascii', 12, 16), 'IHDR');
    assert.equal(png.readUInt32BE(16), 1200);
    assert.equal(png.readUInt32BE(20), 630);
  });
});

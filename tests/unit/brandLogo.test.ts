import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const ROOT = path.resolve(import.meta.dirname, '../..');
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), 'utf8');

test('every picture the brand logo names is in the app, and none is heavier than 160 KB', () => {
  const source = read('src/components/auth/BrandLogo.tsx');
  const names = new Set(
    [...source.matchAll(/file\(`([^`]+)`\)/g)].flatMap(([, name]) =>
      ['light', 'dark'].map((ground) => name.replace('${ground}', ground))
    )
  );
  assert.equal(names.size, 10);
  for (const name of names) {
    const stat = fs.statSync(path.join(ROOT, 'public/assets/brand/cloth', `${name}.webp`));
    assert.ok(stat.size > 5_000 && stat.size < 160_000, `${name}: ${stat.size}`);
  }
});

test('the picture of the other ground is not displayed, so it is not downloaded', () => {
  const css = read('src/index.css');
  assert.match(
    css,
    /:root\[data-theme='dark'\] \.atelier-logo-frame \.atelier-logo-img--light \{\s*display: none;/
  );
  assert.match(
    css,
    /:root\[data-theme='light'\] \.atelier-logo-frame \.atelier-logo-img--dark \{\s*display: none;/
  );
});

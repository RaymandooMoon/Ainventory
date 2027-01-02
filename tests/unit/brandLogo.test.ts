import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const ROOT = path.resolve(import.meta.dirname, '../..');
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), 'utf8');

test('every picture the brand logo names is in the app, and none is heavier than 160 KB', () => {
  const source = read('src/utils/brandLogoSources.ts');
  const names = new Set(
    [...source.matchAll(/file\(`([^`]+)`\)/g)].flatMap(([, name]) =>
      ['light', 'dark'].map((ground) => name.replace('${ground}', ground))
    )
  );
  assert.equal(names.size, 10);
  for (const name of names) {
    const stat = fs.statSync(path.join(ROOT, 'public/assets/brand/cloth-v2', `${name}.webp`));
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

test('mails carry the logo from the site, as a PNG that every mail program shows', async () => {
  const { MAIL_LOGO_URL, mailLogoHtml } = await import('../../server/mailBrand.js');
  const file = path.join(ROOT, 'site/public', new URL(MAIL_LOGO_URL).pathname);
  const png = fs.readFileSync(file);
  assert.equal(png.toString('latin1', 1, 4), 'PNG');
  assert.ok(png.length < 40_000, `${png.length}`);
  assert.match(mailLogoHtml(), /alt="iNVTRY"/);
  for (const mail of ['mailer.js', 'newsletterNotifications.js', 'closetInviteEmail.js', 'routes/newsletterRoutes.js']) {
    const source = read(`server/${mail}`);
    const cards = source.match(/<!doctype html>|<div style="font-family:-apple-system/g)?.length ?? 0;
    assert.ok(cards > 0 && (source.match(/\$\{mailLogoHtml\(\)\}/g)?.length ?? 0) >= cards, mail);
  }
});

test('shared pictures and sheets show the logo, not a typed name', () => {
  const card = read('src/utils/ootdShareCard.ts');
  assert.match(card, /loadBrandLogoPicture\('dark'\)/);
  assert.doesNotMatch(card, /fillText\('IN'/);
  assert.doesNotMatch(read('src/components/ResaleListingKitModal.tsx'), />\s*(iNVTRY|IN)\s*</);
  assert.doesNotMatch(read('src/components/CbtFloatingCloudWidget.tsx'), />\s*iNVTRY\s*</);
});

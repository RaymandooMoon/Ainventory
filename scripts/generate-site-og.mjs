import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const assets = new URL('../site/public/assets/', import.meta.url);
await mkdir(new URL('og/', assets), { recursive: true });

const logo = await sharp(fileURLToPath(new URL('brand/invtry-logo-dark.png', assets)))
  .resize(480)
  .png()
  .toBuffer();

for (const [lang, text] of Object.entries({
  ko: '내 옷으로 미리 입어보는 디지털 옷장',
  en: 'A digital wardrobe to try on your own clothes',
})) {
  // Keep the caption inside the central square even on cropped previews.
  const { data: caption, info } = await sharp({
    text: { text: `<span foreground="white">${text}</span>`, font: 'sans 36', rgba: true },
  })
    .resize({ width: 576, height: 40, fit: 'inside' })
    .png()
    .toBuffer({ resolveWithObject: true });
  const png = await sharp({
    create: { width: 1200, height: 630, channels: 3, background: 'black' },
  }).composite([
    { input: logo, left: 360, top: 192 },
    { input: caption, top: 392, left: Math.round((1200 - info.width) / 2) },
  ]).png({ compressionLevel: 9 }).toBuffer();
  if (png.length >= 500000) throw new Error(`Oversized ${lang} preview`);
  await writeFile(new URL(`og/og-${lang}.png`, assets), png);
}

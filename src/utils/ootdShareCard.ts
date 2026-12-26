import { BRAND_LOGO_ASPECT, loadBrandLogoPicture } from './brandLogoCanvas.ts';

export type OotdCardRatio = '9:16' | '4:5';

export interface OotdShareCardOptions {
  ratio?: OotdCardRatio;
  title?: string;
  weatherLabel?: string;
  showWeather?: boolean;
  showTags?: boolean;
  garmentTags?: string[];
  snapshotUrl?: string;
  garmentImages?: string[];
  lang?: 'ko' | 'en' | string;
}

const LOGO_HEIGHT = 92;
const LOGO_WIDTH = LOGO_HEIGHT * BRAND_LOGO_ASPECT;

/** The text, cut with an ellipsis where it would run into the logo beside it. */
function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  const letters = Array.from(text);
  while (letters.length > 1 && ctx.measureText(`${letters.join('')}…`).width > maxWidth) letters.pop();
  return `${letters.join('').trimEnd()}…`;
}

async function loadCanvasImg(src: string): Promise<HTMLImageElement | null> {
  if (!src || typeof Image === 'undefined') return null;
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export async function renderOotdShareCardPng(options: OotdShareCardOptions): Promise<Blob | null> {
  if (typeof document === 'undefined') return null;
  const ratio = options.ratio === '4:5' ? '4:5' : '9:16';
  const width = 1080;
  const height = ratio === '4:5' ? 1350 : 1920;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Editorial monochrome dark slate backdrop matching Stitch UI-3 Variant B
  const grad = ctx.createLinearGradient(0, 0, 0, height);
  grad.addColorStop(0, '#17171A');
  grad.addColorStop(1, '#0B0B0D');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Subtle top editorial hairline frame
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(36, 36, width - 72, height - 72, 42);
  ctx.stroke();

  // Main visual: either full look snapshot or crisp 2x2 garment collage
  const heroTop = 160;
  const heroHeight = height - 520;
  const mainImg = options.snapshotUrl ? await loadCanvasImg(options.snapshotUrl) : null;
  if (mainImg) {
    const scale = Math.min((width - 140) / Math.max(1, mainImg.width), heroHeight / Math.max(1, mainImg.height));
    const dw = mainImg.width * scale;
    const dh = mainImg.height * scale;
    ctx.drawImage(mainImg, (width - dw) / 2, heroTop + (heroHeight - dh) / 2, dw, dh);
  } else if (Array.isArray(options.garmentImages) && options.garmentImages.length > 0) {
    const loaded = (
      await Promise.all(options.garmentImages.slice(0, 4).map((url) => loadCanvasImg(url)))
    ).filter(Boolean) as HTMLImageElement[];
    const cols = loaded.length <= 1 ? 1 : 2;
    const rows = Math.ceil(loaded.length / cols);
    const cellW = (width - 180) / cols;
    const cellH = Math.min(cellW, heroHeight / Math.max(1, rows));
    const startY = heroTop + (heroHeight - cellH * rows) / 2;
    loaded.forEach((img, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const cx = 90 + col * cellW;
      const cy = startY + row * cellH;
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      ctx.beginPath();
      ctx.roundRect(cx + 14, cy + 14, cellW - 28, cellH - 28, 28);
      ctx.fill();
      const s = Math.min((cellW - 76) / Math.max(1, img.width), (cellH - 76) / Math.max(1, img.height));
      const dw = img.width * s;
      const dh = img.height * s;
      ctx.drawImage(img, cx + (cellW - dw) / 2, cy + (cellH - dh) / 2, dw, dh);
    });
  }

  // Top weather pill
  const weatherText = String(options.weatherLabel ?? '').trim().slice(0, 32);
  if (options.showWeather !== false && weatherText) {
    ctx.font = '600 26px -apple-system, BlinkMacSystemFont, Pretendard, sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.beginPath();
    ctx.roundRect(76, 76, Math.min(540, ctx.measureText(weatherText).width + 64), 62, 31);
    ctx.fill();
    ctx.fillStyle = '#F5F5F7';
    ctx.fillText(weatherText, 108, 116);
  }

  // Floating garment tags above footer
  if (options.showTags !== false && Array.isArray(options.garmentTags) && options.garmentTags.length > 0) {
    let txCursor = 76;
    let tyCursor = height - 290;
    ctx.font = '600 24px -apple-system, BlinkMacSystemFont, Pretendard, sans-serif';
    for (const rawTag of options.garmentTags.slice(0, 5)) {
      const label = String(rawTag || '').trim().slice(0, 24);
      if (!label) continue;
      const pillW = Math.min(width - 152, ctx.measureText(label).width + 48);
      if (txCursor + pillW > width - 76) {
        txCursor = 76;
        tyCursor += 66;
      }
      ctx.fillStyle = 'rgba(255,255,255,0.14)';
      ctx.beginPath();
      ctx.roundRect(txCursor, tyCursor, pillW, 52, 26);
      ctx.fill();
      ctx.fillStyle = '#F5F5F7';
      ctx.fillText(label, txCursor + 24, tyCursor + 34);
      txCursor += pillW + 14;
    }
  }

  // Editorial bottom bar
  ctx.fillStyle = 'rgba(255,255,255,0.68)';
  ctx.font = '600 24px -apple-system, BlinkMacSystemFont, Pretendard, sans-serif';
  ctx.fillText(
    fitText(ctx, (options.title || 'TODAY LOOK').toUpperCase().slice(0, 34), width - 76 - 24 - LOGO_WIDTH - 72),
    76,
    height - 92
  );

  const logo = await loadBrandLogoPicture('dark');
  if (logo) {
    ctx.drawImage(logo, width - 72 - LOGO_WIDTH, height - 146, LOGO_WIDTH, LOGO_HEIGHT);
  } else {
    ctx.textAlign = 'right';
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '800 30px -apple-system, BlinkMacSystemFont, Pretendard, sans-serif';
    ctx.fillText('iNVTRY', width - 76, height - 90);
    ctx.textAlign = 'left';
  }

  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), 'image/png'));
}

export async function shareOrDownloadCardBlob(
  blob: Blob,
  filename: string,
  { title = 'iNVTRY Look', text = '' }: { title?: string; text?: string } = {}
): Promise<'shared' | 'downloaded' | 'cancelled'> {
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      const file = new File([blob], filename, { type: 'image/png' });
      const navWithCanShare = navigator as Navigator & {
        canShare?: (data: ShareData) => boolean;
      };
      if (!navWithCanShare.canShare || navWithCanShare.canShare({ files: [file] })) {
        await navigator.share({ title, text, files: [file] });
        return 'shared';
      }
    } catch (err) {
      if (err && typeof err === 'object' && (err as { name?: unknown }).name === 'AbortError') {
        return 'cancelled';
      }
      // Fall through to download when browser restricts file share
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return 'downloaded';
}

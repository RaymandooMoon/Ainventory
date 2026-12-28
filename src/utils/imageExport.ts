export async function loadCanvasImg(src: string): Promise<HTMLImageElement | null> {
  if (!src || typeof Image === 'undefined') return null;
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/** Paint only in reserved export space, never over the source image. */
export function drawFittingMark(
  ctx: CanvasRenderingContext2D,
  left: number,
  top: number,
  width: number,
  height: number
): void {
  ctx.fillStyle = '#202023';
  ctx.fillRect(left, top, width, height);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `700 ${Math.round(height * 0.54)}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('AI 생성', left + width / 2, top + height / 2, width);
}

/** Render a lossless export copy of a generated sheet or a cached single angle. */
export async function renderFittingExportPng(src: string): Promise<Blob | null> {
  const image = await loadCanvasImg(src);
  if (!image?.naturalWidth || !image.naturalHeight) return null;

  const { naturalWidth: width, naturalHeight: height } = image;
  const stripHeight = Math.max(32, Math.round(width * 0.06));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height + stripHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.drawImage(image, 0, 0);
  drawFittingMark(ctx, 0, height, width, stripHeight);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}

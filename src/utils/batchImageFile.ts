const IMAGE_FILE_EXT_RE = /\.(jpe?g|png|webp|heic|heif|gif|avif|bmp)$/i;

export function isSupportedBatchImageFile(
  file: { type?: string; name?: string } | null | undefined
): boolean {
  if (!file) return false;
  const mime = String(file.type || '').trim().toLowerCase();
  if (mime) return mime.startsWith('image/');
  return IMAGE_FILE_EXT_RE.test(String(file.name || '').trim());
}

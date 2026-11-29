/**
 * Client-side zero-dependency barcode/QR decoder using the browser's native
 * BarcodeDetector API when available (Chrome, Edge, Android WebView / Capacitor).
 * Safely returns `null` on browsers without BarcodeDetector so server-side
 * Gemini Vision OCR handles tag reading transparently.
 */

export interface DetectedBarcodeResult {
  rawValue: string;
  format: string;
}

const PREFERRED_FORMATS = [
  'ean_13',
  'ean_8',
  'upc_a',
  'upc_e',
  'code_128',
  'code_39',
  'itf',
  'qr_code',
];

export async function detectBarcodeFromImageDataUrl(
  dataUrl: string
): Promise<DetectedBarcodeResult | null> {
  if (typeof window === 'undefined' || !dataUrl) return null;
  // oxlint-disable-next-line typescript/no-explicit-any
  const DetectorCtor = (window as any).BarcodeDetector;
  if (typeof DetectorCtor !== 'function') return null;

  try {
    let formats = PREFERRED_FORMATS;
    if (typeof DetectorCtor.getSupportedFormats === 'function') {
      const supported: string[] = await DetectorCtor.getSupportedFormats();
      const filtered = PREFERRED_FORMATS.filter((f) => supported.includes(f));
      if (filtered.length > 0) formats = filtered;
    }

    const detector = new DetectorCtor({ formats });
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('barcode_image_load_failed'));
      el.src = dataUrl;
    });

    const detected = await detector.detect(img);
    if (!Array.isArray(detected) || detected.length === 0) return null;

    // Prefer linear retail barcodes (EAN/UPC/Code128) over QR URLs when multiple exist
    const prioritized =
      detected.find((entry) => entry?.format && entry.format !== 'qr_code' && entry.rawValue) ||
      detected.find((entry) => entry?.rawValue);
    if (!prioritized?.rawValue) return null;

    return {
      rawValue: String(prioritized.rawValue).trim().slice(0, 64),
      format: String(prioritized.format || 'unknown'),
    };
  } catch {
    return null;
  }
}

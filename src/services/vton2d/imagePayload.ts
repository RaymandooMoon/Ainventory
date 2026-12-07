/**
 * vton2d/imagePayload.ts — Auth headers, packshot encoding cache, multimodal slot payloads and studio key inputs.
 * Extracted from the former monolithic src/services/vton2DService.ts, which now re-exports the public API.
 */
import type { GarmentRecord } from '../../contracts/carbonDesignContract.ts';
import { inferBagCarrySpec } from '../../shared/garmentTaxonomy.js';
import {
  apiFetch,
  getStoredToken,
  isCookieSessionActive,
  isSampleDemoMode,
  isStaticStandaloneWithoutApi,
} from '../../utils/api.ts';
import { withPublicBaseUrl } from '../../utils/nativeBridge.ts';
import {
  isBagGarmentItem,
  mirrorRgbaPixelBufferHorizontally,
  normalizeHandedness,
  resolveBagCarryAnatomy,
} from '../vtonQualityControl.ts';
import type { StudioKeyColorInput } from '../weatherPromptBuilder.ts';
import { resolveGarmentCanonicalImageUrl } from './profile.ts';

const PACKSHOT_CACHE_MAX = 40;

const encodedGarmentPackshotCache = new Map<string, string>();

export async function mirrorImageDataUrlHorizontally(
  dataUrl: string,
  mimeType: 'image/png' | 'image/jpeg' = 'image/png'
): Promise<string> {
  if (!dataUrl || typeof document === 'undefined' || typeof Image === 'undefined') {
    return dataUrl;
  }
  return new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      let canvas: HTMLCanvasElement | null = null;
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h) {
          resolve(dataUrl);
          return;
        }
        canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        const imgData = ctx.getImageData(0, 0, w, h);
        const flipped = mirrorRgbaPixelBufferHorizontally(imgData.data, w, h);
        imgData.data.set(flipped);
        ctx.putImageData(imgData, 0, 0);
        resolve(
          mimeType === 'image/jpeg'
            ? canvas.toDataURL('image/jpeg', 0.86)
            : canvas.toDataURL('image/png')
        );
      } catch {
        resolve(dataUrl);
      } finally {
        if (canvas) {
          canvas.width = 0;
          canvas.height = 0;
        }
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

export function buildVtonRequestAuthHeaders(
  extraHeaders: Record<string, string> = {}
): Record<string, string> {
  const headers: Record<string, string> = {};
  if (isSampleDemoMode() || (!getStoredToken() && !isCookieSessionActive())) {
    headers['X-Demo-Mode'] = 'sample';
  }
  return { ...headers, ...extraHeaders };
}

export async function fetchServerGeminiConfigured(): Promise<boolean> {
  if (isStaticStandaloneWithoutApi()) {
    return false;
  }
  try {
    const status = await apiFetch<{ geminiConfigured?: boolean }>('/vton/status', {
      method: 'GET',
      headers: buildVtonRequestAuthHeaders(),
    });
    return Boolean(status?.geminiConfigured);
  } catch {
    return false;
  }
}

async function normalizeImageBlobToJpegDataUrl(blob: Blob): Promise<string | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return null;
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return null;

  const objectUrl = URL.createObjectURL(blob);
  try {
    return await new Promise<string | null>((resolve) => {
      const img = new Image();
      img.onload = () => {
        let canvas: HTMLCanvasElement | null = null;
        try {
          const nw = img.naturalWidth || img.width;
          const nh = img.naturalHeight || img.height;
          if (!nw || !nh) {
            resolve(null);
            return;
          }
          const maxEdge = 640;
          const scale = Math.min(1, maxEdge / Math.max(nw, nh));
          const targetW = Math.max(16, Math.round(nw * scale));
          const targetH = Math.max(16, Math.round(nh * scale));
          canvas = document.createElement('canvas');
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(null);
            return;
          }
          ctx.fillStyle = '#F5F5F7';
          ctx.fillRect(0, 0, targetW, targetH);
          ctx.drawImage(img, 0, 0, targetW, targetH);
          resolve(canvas.toDataURL('image/jpeg', 0.88));
        } catch {
          resolve(null);
        } finally {
          if (canvas) {
            canvas.width = 0;
            canvas.height = 0;
          }
        }
      };
      img.onerror = () => resolve(null);
      img.src = objectUrl;
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function rememberPackshotCache(url: string, dataUrl: string): void {
  if (encodedGarmentPackshotCache.has(url)) {
    encodedGarmentPackshotCache.delete(url);
  }
  while (encodedGarmentPackshotCache.size >= PACKSHOT_CACHE_MAX) {
    const oldest = encodedGarmentPackshotCache.keys().next().value;
    if (!oldest) break;
    encodedGarmentPackshotCache.delete(oldest);
  }
  encodedGarmentPackshotCache.set(url, dataUrl);
}

export async function encodeImageUrlToInlineDataUrl(srcUrl: string): Promise<string | null> {
  if (!srcUrl) return null;
  if (srcUrl.startsWith('data:image/')) return srcUrl;

  const cachedPackshot = encodedGarmentPackshotCache.get(srcUrl);
  if (cachedPackshot) {
    rememberPackshotCache(srcUrl, cachedPackshot);
    return cachedPackshot;
  }

  if (typeof fetch === 'undefined' || typeof FileReader === 'undefined') return null;

  try {
    const res = await fetch(withPublicBaseUrl(srcUrl), { credentials: 'same-origin' });
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob || blob.size === 0 || blob.size > 6 * 1024 * 1024) return null;

    if (blob.type === 'image/webp' || blob.size > 48 * 1024) {
      const normalized = await normalizeImageBlobToJpegDataUrl(blob);
      if (normalized) {
        rememberPackshotCache(srcUrl, normalized);
        return normalized;
      }
    }

    const encoded = await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const result = typeof reader.result === 'string' ? reader.result : null;
        resolve(result && result.startsWith('data:image/') ? result : null);
      };
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
    if (encoded) {
      rememberPackshotCache(srcUrl, encoded);
    }
    return encoded;
  } catch {
    return null;
  }
}

export async function buildMultimodalSlotsPayload(
  equippedGarments: Array<{ slotKey: string; garment: GarmentRecord }>,
  rawHandedness: unknown = 'right'
): Promise<Record<string, Record<string, unknown>>> {
  const payload: Record<string, Record<string, unknown>> = {};
  const handedness = normalizeHandedness(rawHandedness, 'right');
  const bagAnatomy = resolveBagCarryAnatomy(handedness);

  await Promise.all(
    equippedGarments.map(async ({ slotKey, garment }) => {
      const canonicalUrl = resolveGarmentCanonicalImageUrl(garment);
      const isBag = isBagGarmentItem({
        slot: slotKey,
        category: garment.category,
        subcategory: garment.subcategory,
        name: garment.name,
      });
      const bagCarrySpec = isBag ? inferBagCarrySpec(garment) : null;
      const shouldMirrorBagAsset = Boolean(
        isBag && handedness === 'left' && bagCarrySpec?.bag_carry_style !== 'backpack'
      );
      // Fast-path: `/seed/*` and `/uploads/*` packshots already live on the Express server / GCS bucket.
      // Skip redundant client HTTP fetch + canvas re-encoding + multi-MB JSON upload unless mirroring a left-handed bag.
      const canUseServerLocalSeed =
        !shouldMirrorBagAsset &&
        (canonicalUrl.startsWith('/seed/') || canonicalUrl.startsWith('/uploads/'));
      const rawInlineDataUrl = canUseServerLocalSeed
        ? null
        : await encodeImageUrlToInlineDataUrl(canonicalUrl);
      const inlineDataUrl =
        shouldMirrorBagAsset && rawInlineDataUrl
          ? await mirrorImageDataUrlHorizontally(rawInlineDataUrl, 'image/jpeg')
          : rawInlineDataUrl;
      const garmentExt = garment as unknown as Record<string, unknown>;
      const rawFit = typeof garmentExt.fit === 'string' ? garmentExt.fit : null;
      const rawTextureFeel =
        typeof garmentExt.texture_feel === 'string' ? garmentExt.texture_feel : null;
      const rawFitNote = typeof garmentExt.fit_note === 'string' ? garmentExt.fit_note : null;
      const rawDetails = garmentExt.garment_details;
      const rawDetailsJson = garmentExt.garment_details_json;
      const rawNameEn = typeof garmentExt.name_en === 'string' ? garmentExt.name_en : null;
      payload[slotKey] = {
        id: garment.id,
        name: garment.name,
        ...(rawNameEn ? { name_en: rawNameEn } : {}),
        category: garment.category,
        subcategory: garment.subcategory,
        color_name: garment.color_name,
        color_hex: garment.color_hex,
        fabric: garment.fabric,
        formality: garment.formality,
        brand: garment.brand,
        image_url: canonicalUrl,
        ...(rawFit ? { fit: rawFit } : {}),
        ...(rawTextureFeel ? { texture_feel: rawTextureFeel } : {}),
        ...(rawFitNote ? { fit_note: rawFitNote } : {}),
        ...(rawDetails && typeof rawDetails === 'object' ? { garment_details: rawDetails } : {}),
        ...(typeof rawDetailsJson === 'string' && rawDetailsJson.trim()
          ? { garment_details_json: rawDetailsJson }
          : {}),
        isBag,
        has_strap: bagCarrySpec ? bagCarrySpec.has_strap : null,
        bag_carry_style: bagCarrySpec ? bagCarrySpec.bag_carry_style : null,
        bagAssetMirrored: shouldMirrorBagAsset,
        bagCarrySide: isBag ? bagAnatomy.carrySide : null,
        ...(inlineDataUrl ? { packshotDataUrl: inlineDataUrl } : {}),
      };
    })
  );

  return payload;
}

export function extractStudioKeyColorInputs(
  serializedSlots: Record<string, Record<string, unknown>>
): StudioKeyColorInput[] {
  return Object.entries(serializedSlots).map(([slot, it]) => ({
    slot,
    category:
      typeof it.subcategory === 'string'
        ? it.subcategory
        : typeof it.category === 'string'
          ? it.category
          : slot,
    colorHex: typeof it.color_hex === 'string' ? it.color_hex : null,
    colorName: typeof it.color_name === 'string' ? it.color_name : null,
    name: typeof it.name === 'string' ? it.name : null,
  }));
}

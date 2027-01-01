import crypto from 'node:crypto';
import { decodeValidatedDataUrl } from './vtonService.js';
import { MAX_ANALYZE_IMAGE_BYTES } from './garmentVisionService.js';
import { normalizeOrderScreenshot, prepareOutfit, prepareReadingImage, readOrderScreenshot, readOutfitPhoto } from './multiGarmentVision.js';

export function isMultiAddEnabled(env = process.env) {
  return ['1', 'true', 'on'].includes(String(env.MULTI_ADD_ENABLED ?? '').trim().toLowerCase());
}

export function requireMultiAdd(_req, res, next) {
  res.setHeader('Cache-Control', 'no-store');
  if (!isMultiAddEnabled()) return res.status(404).json({ code: 'MULTI_ADD_DISABLED' });
  return next();
}

const coordinate = value => Number.isFinite(value) && value >= 0 && value <= 1;

function invalid(code, lang) {
  const error = lang === 'en' ? 'Check the picture and try again.' : '사진을 확인하고 다시 시도해 주세요.';
  return { code, error };
}

export function multiAddInput(kind, req, lang, compare) {
  const outfit = kind === 'outfit';
  const { image, screenshot, point, closet_owner } = req.body ?? {};
  if (point !== undefined && (!outfit || !coordinate(point?.x) || !coordinate(point?.y))) {
    return { error: invalid('INVALID_POINT', lang) };
  }
  const decoded = decodeValidatedDataUrl(outfit ? image : screenshot, MAX_ANALYZE_IMAGE_BYTES);
  if (!decoded || (outfit ? screenshot : image) !== undefined ||
      (closet_owner !== undefined && typeof closet_owner !== 'string')) {
    return { error: invalid('INVALID_IMAGE', lang) };
  }
  return {
    identity: [kind, decoded.sha256, point?.x, point?.y],
    purpose: 'register',
    run: async (signal) => {
      const buffer = Buffer.from(decoded.base64Data, 'base64');
      let photo;
      try {
        photo = await prepareReadingImage(buffer);
      } catch {
        return { error: invalid('INVALID_IMAGE', lang) };
      }
      signal.throwIfAborted();
      const { json } = outfit ? await readOutfitPhoto(photo, { point, signal }) : await readOrderScreenshot(photo, { signal });
      signal.throwIfAborted();
      const result = outfit
        ? await prepareOutfit(json, buffer, { lang, point, signal })
        : normalizeOrderScreenshot(json, new Date().toISOString().slice(0, 10));
      signal.throwIfAborted();
      const outcome = await compare(req, result.items.map(item => ({ ...item, official_name: item.name })), closet_owner);
      for (const [i, item] of result.items.entries()) {
        const match = outcome.checks?.[i]?.similar_items[0];
        if (!match) continue;
        const url = String(match.image_url ?? '');
        item.duplicate = {
          garment_id: match.id, name: String(match.name ?? '').slice(0, 160),
          image_url: /^\/uploads\/[\w.-]{1,256}$/.test(url) ? url : null,
          level: match.similarity >= 83 ? 'likely' : 'maybe',
        };
      }
      const empty = !result.items.length;
      const code = outfit ? 'NO_GARMENT_FOUND' : 'NO_ORDER_FOUND';
      const message = outfit
        ? (lang === 'en' ? 'No garment found.' : '옷을 찾지 못했어요.')
        : (lang === 'en' ? 'No wearable order lines found.' : '등록할 옷을 주문 내역에서 찾지 못했어요.');
      return { empty, body: { ingest_id: crypto.randomUUID(), ...result, ...(empty ? { code, message } : { message: null }) } };
    },
  };
}

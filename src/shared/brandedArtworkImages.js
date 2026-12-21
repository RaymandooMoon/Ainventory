/**
 * Packshots whose artwork shows a real brand's logo, monogram, signature pattern or signature
 * design (for example a monogram print, a woven-leather pattern, a check umbrella or a
 * well-known watch face). They stay on disk so items already in members' closets keep their
 * pictures, but they are no longer handed out as sample, demo or starter clothes.
 */
export const BRANDED_ARTWORK_IMAGE_URLS = Object.freeze(
  new Set([
    '/seed/st-32-grey-oblique-hightop-sneakers.webp',
    '/seed/st-33-black-milk-geobasket-sneakers.webp',
    '/seed/st-34-olive-melting-hiphop-sneakers.webp',
    '/seed/st-35-burgundy-leather-trainer-sneakers.webp',
    '/seed/st-36-wheat-nubuck-work-boots.webp',
    '/seed/st-40-ivory-web-chunky-sneakers.webp',
    '/seed/st-41-black-cross-leather-cap.webp',
    '/seed/st-44-olive-monogram-mini-duffel.webp',
    '/seed/st-45-forest-woven-leather-tote.webp',
    '/seed/s5-03-camel-wool-umbrella.webp',
    '/seed/s5-06-espresso-leather-watch.webp',
    '/seed/s5-07-yellow-gold-watch.webp',
  ])
);

/** @param {{ image_url?: string } | null | undefined} item */
export function hasBrandedArtwork(item) {
  return BRANDED_ARTWORK_IMAGE_URLS.has(String(item?.image_url || ''));
}

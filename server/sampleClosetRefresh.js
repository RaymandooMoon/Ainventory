import { BRANDED_ARTWORK_IMAGE_URLS } from '../src/shared/brandedArtworkImages.js';
import { LUXURY_STREET_CATALOG_ALL } from '../src/shared/luxuryStreetCatalog.js';
import { SAMPLE_BRAND_RENAMES, SAMPLE_CLOSET_WHERE } from './sampleBrandRenames.js';

/**
 * Sample, demo and starter clothes use invented brand names and no real-brand artwork. Rows
 * already seeded into sample and demo closets (never members' closets) are renamed in place,
 * and rows whose packshot shows a real brand's artwork are removed from those closets only.
 * Idempotent: every statement matches nothing once it has run.
 */
export async function refreshSampleClosetBrandsAndArtwork(db) {
  const brands = (
    await db.prepare(`SELECT DISTINCT brand FROM garments WHERE ${SAMPLE_CLOSET_WHERE}`).all()
  ).map((r) => r.brand);
  for (const oldBrand of brands) {
    const nextBrand = SAMPLE_BRAND_RENAMES[String(oldBrand || '')];
    if (!nextBrand) continue;
    await db
      .prepare(`UPDATE garments SET brand = ? WHERE brand = ? AND ${SAMPLE_CLOSET_WHERE}`)
      .run(nextBrand, oldBrand);
  }
  for (const item of LUXURY_STREET_CATALOG_ALL) {
    for (const legacyName of item.legacy_names || []) {
      await db
        .prepare(`UPDATE garments SET name = ? WHERE name = ? AND image_url = ? AND ${SAMPLE_CLOSET_WHERE}`)
        .run(item.name, legacyName, item.image_url);
    }
  }
  const urls = [...BRANDED_ARTWORK_IMAGE_URLS];
  if (urls.length > 0) {
    await db
      .prepare(
        `DELETE FROM garments WHERE image_url IN (${urls.map(() => '?').join(', ')}) AND ${SAMPLE_CLOSET_WHERE}`
      )
      .run(...urls);
  }
}

import appleSkinAlbedoUrl from './apple-skin-albedo.webp';
import heroEmblem3dUrl from './hero-emblem-3d.webp';
import heroEmblemPaperUrl from './hero-emblem-paper.webp';
import neonArcadeBgUrl from './neon-arcade-bg.webp';
import neonStudioEnvUrl from './neon-studio-env.webp';
import paperCottonGrainUrl from './paper-cotton-grain.webp';
import paperDeskWoodUrl from './paper-desk-wood.webp';
import paperTokenGoldUrl from './paper-token-gold.webp';
import paperTokenRedUrl from './paper-token-red.webp';
import paperTokenSoftUrl from './paper-token-soft.webp';

/**
 * Nano Banana 3 curated visual asset manifest for `/minigame` (APPLE 10 — Neon 3D & Studio 2D).
 * All assets are statically imported through Vite so both `dist/` and `dist-site/`
 * emit immutable hashed `/assets/*.webp` bundles cached offline by `sw.js`.
 */
export const MINIGAME_ASSETS = {
  appleSkinAlbedo: appleSkinAlbedoUrl,
  neonArcadeBg: neonArcadeBgUrl,
  neonStudioEnv: neonStudioEnvUrl,
  heroEmblem3d: heroEmblem3dUrl,
  paperTokenRed: paperTokenRedUrl,
  paperTokenGold: paperTokenGoldUrl,
  paperTokenSoft: paperTokenSoftUrl,
  paperCottonGrain: paperCottonGrainUrl,
  paperDeskWood: paperDeskWoodUrl,
  heroEmblemPaper: heroEmblemPaperUrl,
} as const;

export const ALL_MINIGAME_ASSET_URLS: readonly string[] = Object.values(MINIGAME_ASSETS);

const decodedImages = new Map<string, HTMLImageElement>();
const inflightLoads = new Map<string, Promise<HTMLImageElement | null>>();

export function getCachedMinigameImageSync(url: string): HTMLImageElement | null {
  return decodedImages.get(url) ?? null;
}

export function loadMinigameImage(url: string): Promise<HTMLImageElement | null> {
  if (typeof window === 'undefined' || typeof Image === 'undefined') {
    return Promise.resolve(null);
  }
  const existing = decodedImages.get(url);
  if (existing) {
    return Promise.resolve(existing);
  }
  const inflight = inflightLoads.get(url);
  if (inflight) {
    return inflight;
  }

  const promise = new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      decodedImages.set(url, img);
      inflightLoads.delete(url);
      resolve(img);
    };
    img.onerror = () => {
      inflightLoads.delete(url);
      resolve(null);
    };
    img.src = url;
  });

  inflightLoads.set(url, promise);
  return promise;
}

let preloaded = false;

/**
 * Quietly warms all APPLE 10 WebP assets into browser memory & Service Worker cache
 * so 3D <-> 2D switching and offline launches display immediately with zero pop-in.
 */
export function preloadMinigameAssets(): void {
  if (preloaded || typeof window === 'undefined') return;
  preloaded = true;
  for (const url of ALL_MINIGAME_ASSET_URLS) {
    void loadMinigameImage(url);
  }
}

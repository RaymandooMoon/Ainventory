import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';

const OUT_DIR = path.resolve(process.cwd(), 'site/public/assets/parallax');
fs.mkdirSync(OUT_DIR, { recursive: true });

if (!process.env.GEMINI_API_KEY) {
  console.error('Missing GEMINI_API_KEY in environment.');
  process.exit(1);
}

const imageBetaAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    apiVersion: 'v1beta',
    timeout: 300_000,
    headers: { 'User-Agent': 'aistudio-build' },
  },
});

const SHARED_ART_DIRECTION = [
  'Luxury Korean fashion-tech editorial photography in an Apple HIG monochrome minimal aesthetic.',
  'Palette: deep obsidian charcoal, warm alabaster travertine stone, soft cashmere taupe, and subtle warm champagne-gold rim lighting (#D6B889).',
  'Ultra-clean uncluttered architectural composition with clear depth separation between background, midground, hero garment/subject, and subtle foreground framing element.',
  'No text, no watermarks, no UI overlays, no logos, no letters anywhere in the image.',
].join(' ');

const SCENES = [
  {
    id: 'hero-atelier',
    aspectRatio: '4:3',
    masterPrompt: `${SHARED_ART_DIRECTION} Wide-medium editorial studio photograph of an architectural luxury digital wardrobe atelier: dark honed obsidian stone gallery backdrop with warm recessed gallery light in the far background; a minimalist sculptural translucent frosted-glass architectural dress form in the midground; a sharply tailored camel-stone trench coat layered over charcoal wool knitwear centered in crisp focus; subtle out-of-focus dark silk fabric edge framing the lower-left and lower-right foreground corners.`,
    decomposePrompt:
      'Decompose this exact image into 4 full-canvas parallax layers kept at their exact original coordinates, perspective, and scale (no cropping or recentering): ' +
      'Layer 0 (inpainted opaque background): only the architectural obsidian stone gallery room and recessed ambient lighting with the dress form, coat, and foreground fabric completely removed and cleanly inpainted; ' +
      'Layer 1 (transparent PNG): only the minimalist sculptural dress form stand, subtle floor shadow, and midground ambient rim glow; ' +
      'Layer 2 (transparent PNG): only the sharply tailored camel-stone trench coat and charcoal knitwear centerpiece; ' +
      'Layer 3 (transparent PNG): only the subtle out-of-focus dark silk fabric framing in the immediate lower foreground corners.',
  },
  {
    id: 'studio-4layer',
    aspectRatio: '4:3',
    masterPrompt: `${SHARED_ART_DIRECTION} Editorial 3D fashion fitting studio showcase: matte obsidian architectural studio chamber with a subtle perspective stone tile floor in the background; a sleek minimalist dark-graphite sculptural articulated fitting mannequin silhouette in the midground; a structured 4-layer tailored outfit (charcoal wool blazer draped over ivory cashmere turtleneck and tailored pleated trousers) centered with ultra-crisp woven fabric texture; delicate champagne-gold architectural glass light refraction plane along the bottom foreground edge.`,
    decomposePrompt:
      'Decompose this exact image into 4 full-canvas parallax layers kept at their exact original coordinates and scale: ' +
      'Layer 0 (inpainted opaque background): only the matte obsidian architectural studio room and subtle stone floor with the mannequin, clothing, and foreground glass completely removed and cleanly inpainted; ' +
      'Layer 1 (transparent PNG): only the minimalist dark-graphite sculptural mannequin form and studio floor shadow; ' +
      'Layer 2 (transparent PNG): only the structured 4-layer tailored wool blazer, ivory cashmere turtleneck, and trousers; ' +
      'Layer 3 (transparent PNG): only the delicate foreground champagne-gold glass light edge and subtle specular rim framing.',
  },
  {
    id: 'privacy-cutout',
    aspectRatio: '4:3',
    masterPrompt: `Realistic natural-light smartphone photograph inside a modern lived-in Seoul apartment bedroom: warm oak floor, neatly made linen bed, ceramic bedside lamp, sheer sunlit window curtains, and wooden wardrobe in the background; a sleek matte black hanger suspended from a minimalist brass rail holding a sharply structured beige-stone tailored trench coat dead-center in crisp focus. Authentic everyday home photography lighting, clean separation between the centered trench coat and the bedroom room behind it. No text, no watermarks.`,
    decomposePrompt:
      'Decompose this exact image into 3 full-canvas parallax layers kept at their exact original coordinates and scale: ' +
      'Layer 0 (inpainted opaque background): only the entire Seoul apartment bedroom interior (bed, bedside lamp, curtains, wardrobe, walls, wood floor) with the hanging trench coat and hanger completely removed and cleanly inpainted; ' +
      'Layer 1 (transparent PNG): only the slim brass wardrobe rail, hanger hook, and soft cast shadow behind the coat; ' +
      'Layer 2 (transparent PNG): only the crisp, pixel-clean isolated beige-stone tailored trench coat cutout with clean edges and zero bedroom background.',
  },
  {
    id: 'step-01-buy',
    aspectRatio: '4:3',
    masterPrompt: `${SHARED_ART_DIRECTION} Editorial photograph of an upscale Seoul minimalist boutique showroom: warm limestone display walls and soft architectural shelving in the far background; a row of neutral wool coats on a brushed brass garment rack in the midground; one standout structured camel wool overcoat held forward on a matte hanger in crisp central focus; a subtle blurred dark marble counter edge in the lower foreground.`,
    decomposePrompt:
      'Decompose this exact image into 3 full-canvas parallax layers kept at their exact original coordinates and scale: ' +
      'Layer 0 (inpainted opaque background): only the minimalist limestone boutique interior and distant architectural walls with the central coat and foreground counter removed and cleanly inpainted; ' +
      'Layer 1 (transparent PNG): only the brushed brass garment rack and row of neutral coats in the midground; ' +
      'Layer 2 (transparent PNG): only the standout central camel wool overcoat on its hanger and subtle foreground marble edge.',
  },
  {
    id: 'step-02-scan',
    aspectRatio: '4:3',
    masterPrompt: `${SHARED_ART_DIRECTION} Editorial macro studio scene for garment digitization: cool alabaster limestone architectural backdrop with soft diagonal window shadow in the background; a crisp woven ivory cotton care label tag floating slightly offset in the midground; a sculptural folded charcoal-grey merino wool sweater floating upright in razor-sharp central focus; subtle frosted glass edge along the foreground corner.`,
    decomposePrompt:
      'Decompose this exact image into 3 full-canvas parallax layers kept at their exact original coordinates and scale: ' +
      'Layer 0 (inpainted opaque background): only the alabaster limestone studio backdrop and diagonal shadow with the sweater and tag cleanly removed and inpainted; ' +
      'Layer 1 (transparent PNG): only the woven cotton care label tag and soft ambient cast shadow; ' +
      'Layer 2 (transparent PNG): only the razor-sharp charcoal merino wool sweater centerpiece.',
  },
  {
    id: 'step-03-weather',
    aspectRatio: '4:3',
    masterPrompt: `${SHARED_ART_DIRECTION} Atmospheric editorial photograph on a misty rainy minimalist Seoul street (Seongsu / Hannam modern concrete architecture): soft fog-veiled architectural concrete facade and warm cafe glow in the far background; glistening wet dark slate sidewalk reflections in the midground; a stylish full-length silhouette from shoulders to knees wearing a water-beaded beige tailored trench coat layered over charcoal knitwear centered in crisp focus; subtle dark minimalist umbrella rim and delicate silver raindrop bokeh in the immediate foreground.`,
    decomposePrompt:
      'Decompose this exact image into 4 full-canvas parallax layers kept at their exact original coordinates and scale: ' +
      'Layer 0 (inpainted opaque background): only the misty minimalist concrete Seoul street architecture and wet sidewalk with the person, coat, umbrella, and foreground raindrops cleanly removed and inpainted; ' +
      'Layer 1 (transparent PNG): only the midground architectural rain mist and wet pavement reflection haze; ' +
      'Layer 2 (transparent PNG): only the central figure wearing the beige tailored trench coat and charcoal knitwear; ' +
      'Layer 3 (transparent PNG): only the dark minimalist umbrella rim and delicate silver raindrop bokeh in the foreground.',
  },
  {
    id: 'step-04-share',
    aspectRatio: '4:3',
    masterPrompt: `${SHARED_ART_DIRECTION} High-fashion multi-angle editorial lookbook studio scene: serene travertine and matte charcoal curved cyclorama studio wall in the background; two subtle frosted translucent silhouette echoes hinting at side and back turn angles in the midground; one razor-sharp centered tailored dark charcoal double-breasted blazer over cream silk shirt and wide slacks in front-three-quarter pose; subtle warm champagne floor light bar at the immediate foreground edge.`,
    decomposePrompt:
      'Decompose this exact image into 3 full-canvas parallax layers kept at their exact original coordinates and scale: ' +
      'Layer 0 (inpainted opaque background): only the curved travertine and charcoal studio cyclorama with all silhouettes and central outfit cleanly removed and inpainted; ' +
      'Layer 1 (transparent PNG): only the subtle frosted side and back angle silhouette echoes in the midground; ' +
      'Layer 2 (transparent PNG): only the razor-sharp centered tailored charcoal blazer and cream silk outfit.',
  },
  {
    id: 'step-05-care',
    aspectRatio: '4:3',
    masterPrompt: `${SHARED_ART_DIRECTION} Serene luxury garment care and eco-cleaning atelier photograph: minimalist warm plaster and brushed steel laundry atelier interior in the far background; delicate drifting translucent warm steam wisps lit by champagne rim light in the midground; a freshly pressed ivory cashmere overcoat suspended on a sculpted walnut hanger centered in crisp focus; a soft edge of a breathable matte linen garment cover in the lower foreground.`,
    decomposePrompt:
      'Decompose this exact image into 3 full-canvas parallax layers kept at their exact original coordinates and scale: ' +
      'Layer 0 (inpainted opaque background): only the serene warm plaster and brushed steel garment care atelier interior with the coat, steam, and foreground cover removed and cleanly inpainted; ' +
      'Layer 1 (transparent PNG): only the delicate translucent warm steam wisps and ambient rim glow; ' +
      'Layer 2 (transparent PNG): only the freshly pressed ivory cashmere coat on its walnut hanger and subtle linen cover edge.',
  },
  {
    id: 'step-06-resale',
    aspectRatio: '4:3',
    masterPrompt: `${SHARED_ART_DIRECTION} Editorial still-life of a verified luxury archival garment handover: calm warm alabaster plaster wall and honed travertine table in the far background; an open matte obsidian archival wardrobe box lined with crisp cream tissue paper in the midground; a neatly folded luxury camel wool jacket with a minimal metallic champagne seal tag resting on top in crisp central focus; a sleek dark grosgrain ribbon edge curving softly across the lower foreground.`,
    decomposePrompt:
      'Decompose this exact image into 3 full-canvas parallax layers kept at their exact original coordinates and scale: ' +
      'Layer 0 (inpainted opaque background): only the warm alabaster wall and honed travertine table surface with the box, jacket, and ribbon completely removed and cleanly inpainted; ' +
      'Layer 1 (transparent PNG): only the open matte obsidian archival box and cream tissue lining; ' +
      'Layer 2 (transparent PNG): only the neatly folded camel wool jacket with its metallic champagne seal tag and foreground ribbon edge.',
  },
];

function extractInlineImages(response) {
  const images = [];
  const parts = response.candidates?.[0]?.content?.parts ?? [];
  for (const part of parts) {
    if (part.thought) continue;
    if (part.inlineData?.data) {
      images.push({
        data: part.inlineData.data,
        mimeType: part.inlineData.mimeType ?? 'image/png',
      });
    }
  }
  return images;
}

async function withRetry(label, fn, maxAttempts = 3) {
  let lastErr;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const waitMs = attempt * 3500;
      console.warn(`[${label}] attempt ${attempt} failed: ${err?.message || err}. Retrying in ${waitMs}ms...`);
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }
  throw lastErr;
}

async function generateScene(scene) {
  const metaFile = path.join(OUT_DIR, `${scene.id}.meta.json`);
  if (fs.existsSync(metaFile)) {
    const existing = JSON.parse(fs.readFileSync(metaFile, 'utf-8'));
    if (existing?.layers?.length >= 2) {
      console.log(`[skip] ${scene.id} (${existing.layers.length} layers already generated)`);
      return existing;
    }
  }

  console.log(`[1/2 master] Generating ${scene.id} via gemini-nano-banana-3...`);
  const masterRes = await withRetry(`${scene.id}:master`, () =>
    imageBetaAi.models.generateContent({
      model: 'gemini-nano-banana-3',
      contents: { parts: [{ text: scene.masterPrompt }] },
      config: {
        imageConfig: {
          aspectRatio: scene.aspectRatio,
          imageSize: '1K',
        },
        thinkingConfig: {
          thinkingLevel: ThinkingLevel.MEDIUM,
        },
      },
    })
  );

  const masterImages = extractInlineImages(masterRes);
  if (masterImages.length === 0) {
    throw new Error(`[${scene.id}] Master generation returned no image.`);
  }
  const master = masterImages[0];
  const masterBuf = Buffer.from(master.data, 'base64');
  const masterOutName = `${scene.id}-master.webp`;
  await sharp(masterBuf).webp({ quality: 88 }).toFile(path.join(OUT_DIR, masterOutName));

  console.log(`[2/2 decompose] Decomposing ${scene.id} into pixel-aligned RGBA layers (ThinkingLevel.HIGH)...`);
  const decompRes = await withRetry(`${scene.id}:decompose`, () =>
    imageBetaAi.models.generateContent({
      model: 'gemini-nano-banana-3',
      contents: {
        parts: [
          {
            inlineData: {
              data: master.data,
              mimeType: master.mimeType,
            },
          },
          { text: scene.decomposePrompt },
        ],
      },
      config: {
        imageConfig: {
          aspectRatio: scene.aspectRatio,
          imageSize: '1K',
        },
        thinkingConfig: {
          thinkingLevel: ThinkingLevel.HIGH,
        },
      },
    })
  );

  const layerImages = extractInlineImages(decompRes);
  console.log(`[ok] ${scene.id}: received ${layerImages.length} decomposed layers.`);

  const layers = [];
  for (let i = 0; i < layerImages.length; i++) {
    const img = layerImages[i];
    const buf = Buffer.from(img.data, 'base64');
    const filename = `${scene.id}-l${i}.webp`;
    const isBg = i === 0;
    const processed = sharp(buf).webp(
      isBg ? { quality: 86 } : { quality: 90, alphaQuality: 95 }
    );
    const info = await processed.toFile(path.join(OUT_DIR, filename));
    layers.push({
      index: i,
      src: `/assets/parallax/${filename}`,
      width: info.width,
      height: info.height,
      bytes: info.size,
      transparent: !isBg,
    });
  }

  const record = {
    id: scene.id,
    masterSrc: `/assets/parallax/${masterOutName}`,
    layerCount: layers.length,
    layers,
  };
  fs.writeFileSync(metaFile, JSON.stringify(record, null, 2));
  return record;
}

async function runPool(items, concurrency, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: concurrency }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx]);
    }
  });
  await Promise.all(runners);
  return results;
}

async function main() {
  const filterArg = process.argv[2];
  const targetScenes = filterArg ? SCENES.filter((s) => s.id.includes(filterArg)) : SCENES;
  console.log(`Generating ${targetScenes.length} Nano Banana 3 multi-plane scenes into ${OUT_DIR}`);
  const results = await runPool(targetScenes, 3, generateScene);

  // Merge all existing meta files into a unified manifest
  const manifest = {};
  for (const scene of SCENES) {
    const metaFile = path.join(OUT_DIR, `${scene.id}.meta.json`);
    if (fs.existsSync(metaFile)) {
      manifest[scene.id] = JSON.parse(fs.readFileSync(metaFile, 'utf-8'));
    }
  }
  fs.writeFileSync(path.join(OUT_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log('Done! Manifest scenes:', Object.keys(manifest).join(', '));
  for (const r of results) {
    console.log(`  - ${r.id}: ${r.layerCount} layers (${r.layers.map((l) => `${Math.round(l.bytes / 1024)}KB`).join(', ')})`);
  }
}

main().catch((err) => {
  console.error('Generation failed:', err);
  process.exit(1);
});

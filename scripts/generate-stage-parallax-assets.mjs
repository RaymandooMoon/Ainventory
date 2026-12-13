#!/usr/bin/env node
/**
 * scripts/generate-stage-parallax-assets.mjs
 * ---------------------------------------------------------------------------
 * Patch M1 — Non-destructive Nano Banana 3 (`gemini-nano-banana-3`, v1beta,
 * ThinkingLevel.HIGH) Layer Decomposition & Single-Pass Depth Perception
 * generator for Ainventory's Grade A through S+ stage backgrounds (9 scenes).
 *
 * Reuses existing 896x1200 `public/assets/backgrounds/<id>.jpg` masters
 * without regenerating them — preserving pixel-locked `fixtureEmitters`,
 * architectural identity, and floor framing while cutting generation cost 50%.
 *
 * Usage:
 *   node scripts/generate-stage-parallax-assets.mjs                 # all 9 A~S+ stages
 *   node scripts/generate-stage-parallax-assets.mjs --scene s_grand # filter by id substring
 *   node scripts/generate-stage-parallax-assets.mjs --qa-only       # audit existing WebP assets
 *   node scripts/generate-stage-parallax-assets.mjs --force         # regenerate existing assets
 */

import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';

const ROOT_DIR = process.cwd();
const SRC_BG_DIR = path.resolve(ROOT_DIR, 'public/assets/backgrounds');
const OUT_ROOT = path.resolve(SRC_BG_DIR, 'parallax');
const TARGET_WIDTH = 896;
const TARGET_HEIGHT = 1200;
const DEPTH_WIDTH = 256;
const DEPTH_HEIGHT = 340;
const MAX_CENTER_L2_OPAQUE_RATIO = 0.04;

const LOCK_DIRECTIVE = [
  'Strictly preserve the exact original 896x1200 3:4 pixel coordinates, camera perspective, focal length, color grading, and scale of the input photograph.',
  'Zero cropping, zero recentering, zero horizontal shift, zero zoom, zero added text or watermarks.',
  'Every non-background layer must be a true alpha-transparent PNG with crisp edges and pure alpha=0 everywhere outside that layer.',
].join(' ');

export const GRADE_A_TO_S_PLUS_SCENES = Object.freeze([
  {
    id: 's_palais_royal_outdoor',
    tier: 'S+',
    tierLevel: '4-plane-cinema',
    isOutdoor: true,
    expectedLayers: 3,
    decomposePrompt:
      `${LOCK_DIRECTIVE} Decompose this exact Palais Royal courtyard photograph into 3 pixel-aligned full-canvas parallax layers: ` +
      'Layer 0 (opaque inpainted background): only the pale blue Parisian sky, distant courtyard trees, far stone building behind the colonnade, and the full continuous gravel courtyard and pale foreground paving tiles, with the midground colonnade and right-hand arcade cleanly removed and inpainted; ' +
      'Layer 1 (transparent PNG): only the midground transverse stone colonnade across the left-center and the receding right-hand Palais Royal limestone arcade facade with its hanging lanterns and windows (keep sky, far trees, and open courtyard floor 100% transparent); ' +
      'Layer 2 (transparent PNG, extreme right edge framing only): only the nearest foreground neoclassical limestone arch pilaster and wrought-iron gate rail strictly within the rightmost 18% of the canvas (the entire left and central 82% where a standing model stands must be 100% pure alpha=0 transparent).',
  },
  {
    id: 's_cyber_megacity_plaza',
    tier: 'S+',
    tierLevel: '4-plane-cinema',
    isOutdoor: true,
    expectedLayers: 3,
    decomposePrompt:
      `${LOCK_DIRECTIVE} Decompose this exact Neo-Seoul cyberpunk skybridge photograph into 3 pixel-aligned full-canvas parallax layers: ` +
      'Layer 0 (opaque inpainted background): only the moody dark-blue twilight sky, distant illuminated Seoul skyscrapers and central supertall tower skyline, and the full wet reflective dark stone bridge deck floor, with the side bridge columns, overhead beams, and glass railings cleanly removed and inpainted; ' +
      'Layer 1 (transparent PNG): only the midground receding skybridge pillars, cyan/magenta geometric neon panels, vertical light bars, and recessed side glass balustrades with pink/cyan LED trim (keep the sky, central skyline, and open center walkway floor 100% transparent); ' +
      'Layer 2 (transparent PNG, extreme outer edges only): only the closest immediate foreground dark steel angled overhead girders and outer left/right bridge piers strictly within the outer left 18% and outer right 18% edges (the central 64% vertical corridor where a standing model stands must be 100% pure alpha=0 transparent).',
  },
  {
    id: 's_grand_paris_atelier',
    tier: 'S',
    tierLevel: '4-plane-cinema',
    isOutdoor: false,
    expectedLayers: 3,
    decomposePrompt:
      `${LOCK_DIRECTIVE} Decompose this exact Parisian haute couture grand salon photograph into 3 pixel-aligned full-canvas parallax layers: ` +
      'Layer 0 (opaque inpainted background): only the far end neoclassical arched window wall, the vaulted wrought-iron and frosted-glass skylight ceiling, and the full continuous herringbone oak parquet and white marble floor, with the side colonnade arches, chandeliers, mirrors, and armchairs cleanly removed and inpainted; ' +
      'Layer 1 (transparent PNG): only the midground receding limestone arched colonnades, hanging crystal chandeliers, gilt wall mirrors, brass sconces, and velvet salon armchairs along both left and right sides (keep the vaulted glass roof, far end wall, and open center floor 100% transparent); ' +
      'Layer 2 (transparent PNG, extreme outer edges only): only the nearest foreground carved limestone pilasters and nearest brass wall sconces strictly within the outer left 15% and outer right 15% edges (the central 70% vertical corridor where a standing model stands must be 100% pure alpha=0 transparent).',
  },
  {
    id: 's_cyber_neon_atelier',
    tier: 'S',
    tierLevel: '4-plane-cinema',
    isOutdoor: false,
    expectedLayers: 3,
    decomposePrompt:
      `${LOCK_DIRECTIVE} Decompose this exact dark cyberpunk neon fashion runway lab photograph into 3 pixel-aligned full-canvas parallax layers: ` +
      'Layer 0 (opaque inpainted background): only the far octagonal illuminated doorway wall, dark industrial ceiling truss structure with center ceiling spotlights, and the full reflective glossy obsidian runway floor with subtle colored reflections, with the side corridor portals and wall panels cleanly removed and inpainted; ' +
      'Layer 1 (transparent PNG): only the midground receding dark metallic corridor walls, illuminated white-lined portal arches, glowing purple/cyan/red neon wall signs, and horizontal neon trim lines (keep the far center doorway, overhead ceiling, and center floor 100% transparent); ' +
      'Layer 2 (transparent PNG, extreme outer edges only): only the closest foreground left wall metallic panel with the large violet neon sign and closest right illuminated display niche strictly within the outer left 16% and outer right 16% edges (the central 68% vertical runway corridor where a standing model stands must be 100% pure alpha=0 transparent).',
  },
  {
    id: 'a_sunset_rooftop',
    tier: 'A+',
    tierLevel: '3-plane-relight',
    isOutdoor: true,
    expectedLayers: 2,
    decomposePrompt:
      `${LOCK_DIRECTIVE} Decompose this exact golden-hour rooftop terrace photograph into 2 pixel-aligned full-canvas parallax layers: ` +
      'Layer 0 (opaque inpainted background): only the warm golden-hour sunset sky, distant Barcelona city skyline (towers, spires, distant hills), and the full continuous dark charcoal slate tile terrace floor, with the limestone parapet walls, glass balustrades, and terracotta potted olive tree cleanly removed and inpainted; ' +
      'Layer 1 (transparent PNG): only the travertine stone parapet walls, dark steel and glass balcony railings wrapping the terrace perimeter, and the terracotta potted olive tree with all its leaves on the right side (keep the entire sky, distant city skyline, and central dark slate terrace floor 100% transparent).',
  },
  {
    id: 'a_hannam_terrace_outdoor',
    tier: 'A+',
    tierLevel: '3-plane-relight',
    isOutdoor: true,
    expectedLayers: 2,
    decomposePrompt:
      `${LOCK_DIRECTIVE} Decompose this exact Seoul Hannam gallery rooftop terrace photograph into 2 pixel-aligned full-canvas parallax layers: ` +
      'Layer 0 (opaque inpainted background): only the crisp blue sky with light clouds, distant Han River, Seoul skyline, Namsan Mountain with N Seoul Tower, and the full continuous pale granite tile terrace floor, with the concrete side wall, planter boxes, foliage, and right modern gallery building cleanly removed and inpainted; ' +
      'Layer 1 (transparent PNG): only the left architectural concrete parapet wall, the midground concrete planter with ornamental grasses and shrubs, and the right modern dark-mullion gallery pavilion with corten steel planters and greenery (keep the sky, river, distant skyline/Namsan, and open center granite floor 100% transparent).',
  },
  {
    id: 'a_cyber_neon_alley',
    tier: 'A+',
    tierLevel: '3-plane-relight',
    isOutdoor: true,
    expectedLayers: 2,
    decomposePrompt:
      `${LOCK_DIRECTIVE} Decompose this exact cyberpunk neon alleyway photograph into 2 pixel-aligned full-canvas parallax layers: ` +
      'Layer 0 (opaque inpainted background): only the narrow blue twilight sky corridor, distant background high-rise towers at the far end of the alley, and the full wet reflective cobblestone alley road surface, with the left and right concrete alley facades, neon box signs, and illuminated awnings cleanly removed and inpainted; ' +
      'Layer 1 (transparent PNG): only the left and right receding dark concrete alley building facades, projecting teal/magenta/amber vertical neon sign boxes, and glowing horizontal neon-tube storefront awnings (keep the sky slit, distant end buildings, and open center wet stone walkway 100% transparent).',
  },
  {
    id: 'a_hannam_flagship',
    tier: 'A',
    tierLevel: '3-plane-relight',
    isOutdoor: false,
    expectedLayers: 2,
    decomposePrompt:
      `${LOCK_DIRECTIVE} Decompose this exact minimalist Hannam flagship gallery photograph into 2 pixel-aligned full-canvas parallax layers: ` +
      'Layer 0 (opaque inpainted background): only the far recessed dark plaster monolith wall, marble back returns, recessed bright window light slit, flat matte ceiling with linear light slots, and the full continuous dark slate tile gallery floor, with the stepped side basalt columns and wall sconces cleanly removed and inpainted; ' +
      'Layer 1 (transparent PNG): only the receding stepped dark stone architectural piers/columns lining the left and right walls together with their warm vertical brass-and-alabaster bar sconces (keep the far center wall, ceiling center, and open center slate floor 100% transparent).',
  },
  {
    id: 'a_cyber_arcade_lounge',
    tier: 'A',
    tierLevel: '3-plane-relight',
    isOutdoor: false,
    expectedLayers: 2,
    decomposePrompt:
      `${LOCK_DIRECTIVE} Decompose this exact cyber arcade boutique lounge photograph into 2 pixel-aligned full-canvas parallax layers: ` +
      'Layer 0 (opaque inpainted background): only the far illuminated "FITTING STUDIO" neon glass portal, exposed raw concrete industrial ceiling with black HVAC ductwork and track lights, and the full glossy dark terrazzo corridor floor, with the left and right brushed steel boutique walls, hanging clothing racks, and side neon signs cleanly removed and inpainted; ' +
      'Layer 1 (transparent PNG): only the left and right brushed steel display walls, hanging streetwear clothing racks, magenta/lime neon geometric and "NEON LOUNGE" wall signs, and foreground vertical electric-blue neon tubes along both side walls (keep the far fitting studio portal, overhead ducts, and center terrazzo floor 100% transparent).',
  },
]);

const DEPTH_PROMPT = [
  LOCK_DIRECTIVE,
  'Generate a single crisp grayscale metric depth map of this exact architectural photograph.',
  'Pure white (#FFFFFF) = closest foreground architectural elements near the camera lens.',
  'Mid-gray (#808080) = midground columns, walls, railings, furniture, and floor standing zone.',
  'Pure black (#000000) = farthest sky, distant city horizon, or deep back wall.',
  'Smooth continuous depth gradients along the receding floor and side walls with razor-sharp occlusion silhouettes around pillars, trees, railings, and neon signs. Strictly grayscale only.',
].join(' ');

function parseCliArgs(argv) {
  const args = { sceneFilter: '', qaOnly: false, force: false, skipDepth: false, concurrency: 2 };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--qa-only') args.qaOnly = true;
    else if (token === '--force') args.force = true;
    else if (token === '--skip-depth') args.skipDepth = true;
    else if (token === '--scene' && argv[i + 1]) {
      args.sceneFilter = argv[i + 1];
      i += 1;
    } else if (token === '--concurrency' && argv[i + 1]) {
      args.concurrency = Math.max(1, Math.min(4, Number(argv[i + 1]) || 2));
      i += 1;
    }
  }
  return args;
}

function createNanoBananaClient() {
  const apiKey = process.env.GEMINI_RAW_API_KEY || process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('Missing GEMINI_RAW_API_KEY or GEMINI_API_KEY in environment.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      apiVersion: 'v1beta',
      timeout: 300_000,
      headers: { 'User-Agent': 'aistudio-build' },
    },
  });
}

function extractInlineImages(response) {
  const images = [];
  const parts = response?.candidates?.[0]?.content?.parts ?? [];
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
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await fn(attempt);
    } catch (err) {
      lastErr = err;
      const waitMs = attempt * 4000;
      console.warn(`[${label}] attempt ${attempt} failed: ${err?.message || err}. Retrying in ${waitMs}ms...`);
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }
  throw lastErr;
}

async function analyzeAlphaMetrics(rgbaBuf, width, height) {
  let opaqueAll = 0;
  let transparentAll = 0;
  let centerTotal = 0;
  let centerOpaque = 0;
  const xMin = Math.floor(width * 0.27);
  const xMax = Math.ceil(width * 0.73);
  const yMin = Math.floor(height * 0.12);
  const yMax = Math.ceil(height * 0.92);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const alpha = rgbaBuf[(y * width + x) * 4 + 3];
      const isOpaque = alpha >= 32;
      if (isOpaque) opaqueAll += 1;
      else transparentAll += 1;
      if (x >= xMin && x < xMax && y >= yMin && y < yMax) {
        centerTotal += 1;
        if (isOpaque) centerOpaque += 1;
      }
    }
  }
  const total = width * height;
  return {
    opaqueRatio: Number((opaqueAll / total).toFixed(4)),
    transparentRatio: Number((transparentAll / total).toFixed(4)),
    centerSafeOpaqueRatio: Number((centerOpaque / Math.max(1, centerTotal)).toFixed(4)),
  };
}

async function computeCompositeMae(originalPath, layerPaths) {
  const [origRaw, compRaw] = await Promise.all([
    sharp(originalPath).resize(TARGET_WIDTH, TARGET_HEIGHT, { fit: 'fill' }).removeAlpha().raw().toBuffer(),
    sharp(layerPaths[0])
      .resize(TARGET_WIDTH, TARGET_HEIGHT, { fit: 'fill' })
      .composite(layerPaths.slice(1).map((input) => ({ input })))
      .removeAlpha()
      .raw()
      .toBuffer(),
  ]);
  let diffSum = 0;
  const len = Math.min(origRaw.length, compRaw.length);
  for (let i = 0; i < len; i += 1) diffSum += Math.abs(origRaw[i] - compRaw[i]);
  return Number((diffSum / Math.max(1, len)).toFixed(2));
}

async function inspectSceneQuality(scene, sceneDir) {
  const srcPath = path.join(SRC_BG_DIR, `${scene.id}.jpg`);
  const planeNames = ['l0-backdrop.webp', 'l1-midground.webp'];
  if (scene.expectedLayers >= 3) planeNames.push('l2-foreground.webp');
  const layerPaths = planeNames.map((n) => path.join(sceneDir, n));
  const missing = layerPaths.filter((p) => !fs.existsSync(p));
  if (missing.length > 0) {
    return { passed: false, issues: [`missing_files:${missing.map((m) => path.basename(m)).join(',')}`] };
  }

  const issues = [];
  const layerStats = [];
  let totalBytes = 0;
  for (let i = 0; i < layerPaths.length; i += 1) {
    const stat = fs.statSync(layerPaths[i]);
    totalBytes += stat.size;
    const { data, info } = await sharp(layerPaths[i])
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const alpha = await analyzeAlphaMetrics(data, info.width, info.height);
    layerStats.push({ file: planeNames[i], bytes: stat.size, ...alpha });
    if (i === 1 && (alpha.transparentRatio < 0.15 || alpha.opaqueRatio < 0.05)) {
      issues.push(`l1_alpha_out_of_range(opaque=${alpha.opaqueRatio},trans=${alpha.transparentRatio})`);
    }
    if (i === 2 && alpha.centerSafeOpaqueRatio > MAX_CENTER_L2_OPAQUE_RATIO) {
      issues.push(`l2_center_occluded(opaque=${alpha.centerSafeOpaqueRatio})`);
    }
  }
  const compositeMae = await computeCompositeMae(srcPath, layerPaths);
  const depthPath = path.join(sceneDir, 'depth.webp');
  const depthBytes = fs.existsSync(depthPath) ? fs.statSync(depthPath).size : 0;
  return {
    passed: issues.length === 0,
    compositeMae,
    totalBytes,
    depthBytes,
    layerStats,
    issues,
  };
}

async function saveNormalizedLayer(base64Data, outPath, isOpaqueBg) {
  const rawBuf = Buffer.from(base64Data, 'base64');
  const pipeline = sharp(rawBuf).resize(TARGET_WIDTH, TARGET_HEIGHT, { fit: 'fill' });
  const webpOpts = isOpaqueBg ? { quality: 86 } : { quality: 90, alphaQuality: 95 };
  const info = await pipeline.webp(webpOpts).toFile(outPath);
  return { width: info.width, height: info.height, bytes: info.size };
}

async function generateDepthAsset(ai, srcBase64, scene, sceneDir) {
  const depthPath = path.join(sceneDir, 'depth.webp');
  const res = await withRetry(`${scene.id}:depth`, () =>
    ai.models.generateContent({
      model: 'gemini-nano-banana-3',
      contents: {
        parts: [
          { inlineData: { data: srcBase64, mimeType: 'image/jpeg' } },
          { text: DEPTH_PROMPT },
        ],
      },
      config: {
        imageConfig: { aspectRatio: '3:4', imageSize: '1K' },
        thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH },
      },
    })
  );
  const imgs = extractInlineImages(res);
  if (imgs.length === 0) throw new Error(`[${scene.id}] Depth call returned no image.`);
  const info = await sharp(Buffer.from(imgs[0].data, 'base64'))
    .resize(DEPTH_WIDTH, DEPTH_HEIGHT, { fit: 'fill' })
    .grayscale()
    .webp({ quality: 84 })
    .toFile(depthPath);
  return { src: `/assets/backgrounds/parallax/${scene.id}/depth.webp`, bytes: info.size };
}

async function decomposeSceneLayers(ai, srcBase64, scene, sceneDir) {
  const planeNames = ['l0-backdrop.webp', 'l1-midground.webp'];
  if (scene.expectedLayers >= 3) planeNames.push('l2-foreground.webp');

  const imgs = await withRetry(`${scene.id}:decompose`, async (attempt) => {
    const extraHint =
      attempt > 1
        ? ` IMPORTANT: You MUST return exactly ${scene.expectedLayers} separate image parts in order (Layer 0..Layer ${scene.expectedLayers - 1}) with true alpha transparency on Layer 1${scene.expectedLayers === 3 ? ' and Layer 2 (keeping the central 64% vertical corridor 100% alpha=0 transparent)' : ''}.`
        : '';
    const res = await ai.models.generateContent({
      model: 'gemini-nano-banana-3',
      contents: {
        parts: [
          { inlineData: { data: srcBase64, mimeType: 'image/jpeg' } },
          { text: `${scene.decomposePrompt}${extraHint}` },
        ],
      },
      config: {
        imageConfig: { aspectRatio: '3:4', imageSize: '1K' },
        thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH },
      },
    });
    const out = extractInlineImages(res);
    if (out.length < scene.expectedLayers) {
      throw new Error(`Expected ${scene.expectedLayers} layers, got ${out.length}`);
    }
    return out.slice(0, scene.expectedLayers);
  });

  const saved = [];
  for (let i = 0; i < planeNames.length; i += 1) {
    const outPath = path.join(sceneDir, planeNames[i]);
    const info = await saveNormalizedLayer(imgs[i].data, outPath, i === 0);
    saved.push({
      role: i === 0 ? 'backdrop' : i === 1 ? 'midground' : 'foreground',
      src: `/assets/backgrounds/parallax/${scene.id}/${planeNames[i]}`,
      ...info,
    });
  }
  return saved;
}

async function processScene(ai, scene, args) {
  const sceneDir = path.join(OUT_ROOT, scene.id);
  fs.mkdirSync(sceneDir, { recursive: true });
  const metaPath = path.join(sceneDir, 'meta.json');

  if (args.qaOnly) {
    const qa = await inspectSceneQuality(scene, sceneDir);
    console.log(`[qa] ${scene.id} (${scene.tier}): passed=${qa.passed} mae=${qa.compositeMae ?? 'n/a'} total=${Math.round((qa.totalBytes || 0) / 1024)}KB issues=${qa.issues.join(';') || 'none'}`);
    return { id: scene.id, tier: scene.tier, qa };
  }

  if (!args.force && fs.existsSync(metaPath)) {
    const qa = await inspectSceneQuality(scene, sceneDir);
    if (qa.passed && (args.skipDepth || qa.depthBytes > 0)) {
      console.log(`[skip] ${scene.id} (${scene.tier}) already passes QA (mae=${qa.compositeMae}, ${Math.round(qa.totalBytes / 1024)}KB)`);
      return JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    }
  }

  const srcPath = path.join(SRC_BG_DIR, `${scene.id}.jpg`);
  const srcBase64 = fs.readFileSync(srcPath).toString('base64');
  console.log(`[1/2] Decomposing ${scene.id} (${scene.tier}, ${scene.expectedLayers} layers) via gemini-nano-banana-3...`);
  const planes = await decomposeSceneLayers(ai, srcBase64, scene, sceneDir);
  let depth = null;
  if (!args.skipDepth) {
    console.log(`[2/2] Extracting depth map for ${scene.id}...`);
    depth = await generateDepthAsset(ai, srcBase64, scene, sceneDir);
  }
  const qa = await inspectSceneQuality(scene, sceneDir);
  const record = {
    id: scene.id,
    tier: scene.tier,
    tierLevel: scene.tierLevel,
    isOutdoor: scene.isOutdoor,
    planes,
    depthMapUrl: depth?.src ?? null,
    depthBytes: depth?.bytes ?? 0,
    qa,
    generatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(metaPath, JSON.stringify(record, null, 2));
  console.log(`[done] ${scene.id}: passed=${qa.passed} mae=${qa.compositeMae} total=${Math.round(qa.totalBytes / 1024)}KB depth=${Math.round((depth?.bytes || 0) / 1024)}KB issues=${qa.issues.join(';') || 'none'}`);
  return record;
}

async function runPool(items, concurrency, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: concurrency }, async () => {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      results[idx] = await worker(items[idx]);
    }
  });
  await Promise.all(runners);
  return results;
}

async function writeUnifiedManifest() {
  const manifest = {};
  for (const scene of GRADE_A_TO_S_PLUS_SCENES) {
    const metaPath = path.join(OUT_ROOT, scene.id, 'meta.json');
    if (fs.existsSync(metaPath)) {
      manifest[scene.id] = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    }
  }
  fs.mkdirSync(OUT_ROOT, { recursive: true });
  fs.writeFileSync(path.join(OUT_ROOT, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return manifest;
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  const ai = args.qaOnly ? null : createNanoBananaClient();
  const targets = args.sceneFilter
    ? GRADE_A_TO_S_PLUS_SCENES.filter((s) => s.id.includes(args.sceneFilter))
    : GRADE_A_TO_S_PLUS_SCENES;
  if (targets.length === 0) {
    console.error(`No Grade A..S+ scene matched filter "${args.sceneFilter}"`);
    process.exit(1);
  }
  console.log(`Processing ${targets.length} Grade A..S+ stage background(s) (qaOnly=${args.qaOnly})...`);
  const results = await runPool(targets, args.concurrency, (scene) => processScene(ai, scene, args));
  if (!args.qaOnly) await writeUnifiedManifest();
  const failed = results.filter((r) => !r?.qa?.passed);
  if (failed.length > 0) {
    console.warn(`QA warnings on ${failed.length} scene(s): ${failed.map((f) => `${f.id}(${f.qa.issues.join(',')})`).join(', ')}`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error('Stage parallax generation failed:', err);
    process.exit(1);
  });
}

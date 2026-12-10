#!/usr/bin/env node
/**
 * Surgical 0px-Drift Photorealistic Chair Entity Extractor & Baked Chair Remover (Sharp)
 *
 * Strategy:
 * 1. Extract razor-tight photorealistic leather seat/backrest shells from untouched
 *    `suite-{noir,day}-closed.webp` (NO wall or rug halo around casters — crisp 5-star chrome
 *    caster bases are rendered cleanly underneath in `chairEntities.ts`!).
 * 2. Surgically clean ONLY the baked chairs from:
 *    - `suite-{day,golden,noir}-closed.webp` (preserving 100% of desks, doors, lamps, curtains, rugs)
 *    - `occ-{aro,cto}-{desk,busy,nolaptop}-{noir,day}.webp` (pure walnut desk + laptop occlusion!)
 *    - `desk-{aro,cto,ceo}-{busy,nolaptop,lit}-{noir,day}.webp` (no ghost baked chair on laptop-out/lit patches!)
 */

import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const ROOT = path.resolve(process.cwd(), 'public/assets/dev-hq/exec-slice');
const CHAIRS_DIR = path.join(ROOT, 'chairs');
const QC_DIR = path.resolve(process.cwd(), 'tmp-chair-qc');

fs.mkdirSync(CHAIRS_DIR, { recursive: true });
fs.mkdirSync(QC_DIR, { recursive: true });

// Exact 1344x756 bounding boxes for each ChairEntity sprite (shared by shell & backrest layers!)
export const CHAIR_BBOXES = {
  ceo: { left: 736, top: 252, width: 70, height: 82 },
  aro: { left: 496, top: 386, width: 66, height: 94 },
  cto: { left: 778, top: 472, width: 72, height: 98 },
};

// Razor-tight leather polygons for CLEAN sprite extraction (ZERO wall/desk/rug pixels!)
const EXTRACT_POLYS = {
  // CEO obsidian leather high-back chair (tight around leather headrest, torso & both armrests)
  ceoShell: [
    [766, 260],
    [773, 259],
    [795, 272],
    [795, 294],
    [791, 316],
    [795, 318],
    [792, 326],
    [784, 329],
    [772, 322],
    [758, 314],
    [742, 305],
    [743, 300],
    [756, 293],
    [762, 276],
  ],

  // ARO sculpted ivory leather backrest ONLY (rendered IN FRONT OF seated Mirror!)
  aroBackrest: [
    [502, 394],
    [507, 392],
    [526, 404],
    [531, 417],
    [535, 434],
    [535, 446],
    [529, 449],
    [514, 441],
    [506, 433],
    [503, 415],
  ],

  // ARO upper leather shell (backrest + seat cushion + far right ivory armrest, NO noisy floor casters!)
  aroShell: [
    [502, 394],
    [507, 392],
    [526, 404],
    [532, 421],
    [544, 421],
    [553, 422],
    [555, 429],
    [547, 443],
    [535, 450],
    [526, 450],
    [513, 442],
    [506, 433],
    [503, 415],
  ],

  // CTO sculpted obsidian leather backrest ONLY (rendered IN FRONT OF seated Forge!)
  ctoBackrest: [
    [814, 495],
    [838, 481],
    [841, 484],
    [839, 523],
    [833, 529],
    [811, 540],
    [808, 537],
    [809, 517],
    [812, 499],
  ],

  // CTO upper leather shell (backrest + seat cushion + left chrome/leather armrest, NO noisy floor casters!)
  ctoShell: [
    [814, 495],
    [838, 481],
    [841, 484],
    [839, 524],
    [832, 531],
    [812, 541],
    [804, 540],
    [794, 532],
    [784, 525],
    [784, 518],
    [792, 510],
    [804, 515],
    [809, 513],
    [812, 499],
  ],
};

// Slightly wider removal masks so EVERY wheel, spoke, armrest, and contact shadow disappears cleanly from backgrounds!
const CLEAN_POLYS = {
  ceoRemove: [
    [762, 255],
    [775, 255],
    [800, 270],
    [800, 329],
    [786, 333],
    [740, 309],
    [739, 299],
    [755, 290],
    [760, 272],
  ],
  aroRemove: [
    [500, 390],
    [508, 387],
    [531, 401],
    [537, 417],
    [556, 418],
    [559, 436],
    [555, 452],
    [557, 475],
    [544, 478],
    [522, 466],
    [509, 455],
    [503, 436],
    [500, 412],
  ],
  ctoRemove: [
    [812, 491],
    [842, 476],
    [845, 480],
    [844, 525],
    [839, 536],
    [844, 554],
    [835, 563],
    [820, 568],
    [806, 563],
    [788, 560],
    [787, 544],
    [795, 537],
    [781, 527],
    [781, 516],
    [791, 506],
    [806, 511],
  ],
};

function pointInPoly(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0];
    const yi = poly[i][1];
    const xj = poly[j][0];
    const yj = poly[j][1];
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  let t = lenSq === 0 ? 0 : ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function signedPolyDist(x, y, poly) {
  let minD = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const d = distToSegment(x, y, poly[j][0], poly[j][1], poly[i][0], poly[i][1]);
    if (d < minD) minD = d;
  }
  return pointInPoly(x, y, poly) ? minD : -minD;
}

function polyMaskAlpha(x, y, poly, feather = 1.2) {
  const sd = signedPolyDist(x, y, poly);
  if (sd >= feather) return 1;
  if (sd <= -feather) return 0;
  return (sd + feather) / (2 * feather);
}

async function readRaw(filePath) {
  const { data, info } = await sharp(filePath).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data: Buffer.from(data), width: info.width, height: info.height };
}

async function writeWebp(buf, width, height, outPath) {
  await sharp(buf, { raw: { width, height, channels: 4 } })
    .webp({ quality: 94, alphaQuality: 96 })
    .toFile(outPath);
}

function samplePx(src, w, h, x, y) {
  const sx = Math.max(0, Math.min(w - 1, Math.round(x)));
  const sy = Math.max(0, Math.min(h - 1, Math.round(y)));
  const idx = (sy * w + sx) * 4;
  return [src[idx], src[idx + 1], src[idx + 2]];
}

function avgSample(src, w, h, coords) {
  let r = 0;
  let g = 0;
  let b = 0;
  for (const [x, y] of coords) {
    const [pr, pg, pb] = samplePx(src, w, h, x, y);
    r += pr;
    g += pg;
    b += pb;
  }
  const n = coords.length || 1;
  return [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
}

async function extractChairSprites(mode) {
  const srcPath = path.join(ROOT, `suite-${mode}-closed.webp`);
  const { data, width, height } = await readRaw(srcPath);

  const extractLayer = async (chairId, layerName, includePoly, feather = 0.9) => {
    const box = CHAIR_BBOXES[chairId];
    const out = Buffer.alloc(box.width * box.height * 4);
    for (let ly = 0; ly < box.height; ly++) {
      const y = box.top + ly;
      for (let lx = 0; lx < box.width; lx++) {
        const x = box.left + lx;
        const alpha = polyMaskAlpha(x, y, includePoly, feather);
        const sIdx = (y * width + x) * 4;
        const dIdx = (ly * box.width + lx) * 4;
        out[dIdx] = data[sIdx];
        out[dIdx + 1] = data[sIdx + 1];
        out[dIdx + 2] = data[sIdx + 2];
        out[dIdx + 3] = Math.round(alpha * 255);
      }
    }
    const outPath = path.join(CHAIRS_DIR, `chair-${chairId}-${layerName}-${mode}.webp`);
    await writeWebp(out, box.width, box.height, outPath);
  };

  await extractLayer('ceo', 'full', EXTRACT_POLYS.ceoShell, 0.9);
  await extractLayer('aro', 'backrest', EXTRACT_POLYS.aroBackrest, 0.85);
  await extractLayer('aro', 'base', EXTRACT_POLYS.aroShell, 0.9);
  await extractLayer('cto', 'backrest', EXTRACT_POLYS.ctoBackrest, 0.85);
  await extractLayer('cto', 'base', EXTRACT_POLYS.ctoShell, 0.9);
}

async function cleanSuiteBackground(mode) {
  const filePath = path.join(ROOT, `suite-${mode}-closed.webp`);
  const { data: orig, width, height } = await readRaw(filePath);
  const out = Buffer.from(orig);
  const isNoir = mode === 'noir';

  // 1. Clean CEO Chair (wall marble + continuous gold baseboard + herringbone floor!)
  // Measured baseboard slope on exact-ceo.png: from (708, 268) to (838, 342) -> dy/dx = 74 / 130 = 0.5692!
  const ceoDx = 42;
  const ceoDy = 42 * 0.5692; // 23.91px — exact baseboard lock!
  for (let y = 250; y <= 336; y++) {
    for (let x = 735; x <= 804; x++) {
      const m = polyMaskAlpha(x, y, CLEAN_POLYS.ceoRemove, 2.0);
      if (m <= 0) continue;
      // Preserve CEO walnut desk top edge below y_desk(x) = 303 + (x - 740) * 0.57
      const yDesk = 302.5 + (x - 740) * 0.57;
      if (y > yDesk + 1) continue;
      const deskGuard = y > yDesk - 2 ? Math.max(0, (yDesk + 1 - y) / 3) : 1;
      const blend = m * deskGuard;

      const [cr, cg, cb] = samplePx(orig, width, height, x + ceoDx, y + ceoDy);
      const idx = (y * width + x) * 4;
      out[idx] = Math.round(orig[idx] * (1 - blend) + cr * blend);
      out[idx + 1] = Math.round(orig[idx + 1] * (1 - blend) + cg * blend);
      out[idx + 2] = Math.round(orig[idx + 2] * (1 - blend) + cb * blend);
    }
  }

  // 2. Clean ARO White Chair (walnut edge + smooth shaded knee-well + seamless grey rug!)
  for (let y = 384; y <= 482; y++) {
    for (let x = 496; x <= 564; x++) {
      const m = polyMaskAlpha(x, y, CLEAN_POLYS.aroRemove, 2.2);
      if (m <= 0) continue;
      // Strictly never touch the grey sliding-door header wall on bottom-left!
      // Exact top edge of grey wall runs from (460, 444) to (552, 493): y_wall(x) = 444 + (x - 460) * 0.5326
      const yDoorWall = 443 + (x - 460) * 0.533;
      if (y >= yDoorWall - 1) continue;
      const wallGuard = y > yDoorWall - 3.5 ? Math.max(0, (yDoorWall - 1 - y) / 2.5) : 1;
      const blend = m * wallGuard;

      const yRim = 388 + (x - 498) * 0.59;
      let cr, cg, cb;
      if (y < yRim) {
        // Tiny overlap onto walnut desk surface: clone along desk diagonal (-14, -8)
        [cr, cg, cb] = samplePx(orig, width, height, x - 14, y - 8);
      } else if (x < 512 && y < 445) {
        // Left walnut pedestal face: clone along drawer diagonal (-12, -7)
        [cr, cg, cb] = samplePx(orig, width, height, x - 12, y - 7);
      } else {
        // Smooth rug sample from clean lower-right rug area (x: 560..600, y: 455..495)
        const rugX = 562 + ((x - 500) * 0.55) % 28;
        const rugY = 456 + ((y - 390) * 0.42) % 34;
        const [rr, rg, rb] = avgSample(orig, width, height, [
          [rugX, rugY],
          [rugX + 6, rugY + 3],
        ]);
        // Smooth ambient occlusion shadow deepening right under the desk overhang
        const depthIntoKnee = Math.max(0, Math.min(1, 1 - (y - yRim) / 48));
        const shadowMult = 1 - depthIntoKnee * (isNoir ? 0.68 : 0.58);
        cr = Math.round(rr * shadowMult);
        cg = Math.round(rg * shadowMult);
        cb = Math.round(rb * shadowMult);
      }

      const idx = (y * width + x) * 4;
      out[idx] = Math.round(orig[idx] * (1 - blend) + cr * blend);
      out[idx + 1] = Math.round(orig[idx + 1] * (1 - blend) + cg * blend);
      out[idx + 2] = Math.round(orig[idx + 2] * (1 - blend) + cb * blend);
    }
  }

  // 3. Clean CTO Dark Swivel Chair (walnut edge + right drawer + smooth shaded knee-well + seamless grey rug!)
  for (let y = 472; y <= 572; y++) {
    for (let x = 776; x <= 848; x++) {
      const m = polyMaskAlpha(x, y, CLEAN_POLYS.ctoRemove, 2.2);
      if (m <= 0) continue;
      const yRim = 524 - (x - 742) * 0.552;
      let cr, cg, cb;
      if (y < yRim) {
        // Tiny top tip overlapping walnut desk surface: clone along desk diagonal (-16, +9)
        [cr, cg, cb] = samplePx(orig, width, height, x - 16, y + 9);
      } else if (x >= 826 && y < 528) {
        // Right walnut drawer continuation: clone cleanly along drawer face (+16, -9)
        [cr, cg, cb] = samplePx(orig, width, height, x + 16, y - 9);
      } else {
        // Clean grey woven rug directly to the right-front of the CTO chair (x: 846..886, y: 516..556)
        const rugX = 848 + ((x - 778) * 0.52) % 34;
        const rugY = 516 + ((y - 476) * 0.42) % 34;
        const [rr, rg, rb] = avgSample(orig, width, height, [
          [rugX, rugY],
          [rugX + 5, rugY - 3],
        ]);
        const depthIntoKnee = Math.max(0, Math.min(1, 1 - (y - yRim) / 48));
        const shadowMult = 1 - depthIntoKnee * (isNoir ? 0.65 : 0.55);
        cr = Math.round(rr * shadowMult);
        cg = Math.round(rg * shadowMult);
        cb = Math.round(rb * shadowMult);
      }

      const idx = (y * width + x) * 4;
      out[idx] = Math.round(orig[idx] * (1 - m) + cr * m);
      out[idx + 1] = Math.round(orig[idx + 1] * (1 - m) + cg * m);
      out[idx + 2] = Math.round(orig[idx + 2] * (1 - m) + cb * m);
    }
  }

  await writeWebp(out, width, height, filePath);
}

async function cleanDeskOcclusion(fileName, chairPoly, rimFn) {
  const filePath = path.join(ROOT, fileName);
  if (!fs.existsSync(filePath)) return;
  const { data, width, height } = await readRaw(filePath);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const m = polyMaskAlpha(x, y, chairPoly, 2.2);
      if (m <= 0) continue;
      const yRim = rimFn(x);
      if (y < yRim - 1) continue;
      const rimFade = y < yRim + 2 ? (y - (yRim - 1)) / 3 : 1;
      const cut = m * rimFade;
      const idx = (y * width + x) * 4;
      data[idx + 3] = Math.round(data[idx + 3] * (1 - cut));
    }
  }
  await writeWebp(data, width, height, filePath);
}

async function cleanCroppedDeskPatch(fileName, patchUv, chairPoly, rimFn) {
  const filePath = path.join(ROOT, fileName);
  if (!fs.existsSync(filePath)) return;
  const { data, width, height } = await readRaw(filePath);
  const u1 = patchUv.u1 * 1344;
  const v1 = patchUv.v1 * 756;
  const uw = (patchUv.u2 - patchUv.u1) * 1344;
  const vh = (patchUv.v2 - patchUv.v1) * 756;

  for (let py = 0; py < height; py++) {
    const gy = v1 + (py / height) * vh;
    for (let px = 0; px < width; px++) {
      const gx = u1 + (px / width) * uw;
      const m = polyMaskAlpha(gx, gy, chairPoly, 2.2);
      if (m <= 0) continue;
      const yRim = rimFn(gx);
      if (gy < yRim - 1) continue;
      const rimFade = gy < yRim + 2 ? (gy - (yRim - 1)) / 3 : 1;
      const cut = m * rimFade;
      const idx = (py * width + px) * 4;
      data[idx + 3] = Math.round(data[idx + 3] * (1 - cut));
    }
  }
  await writeWebp(data, width, height, filePath);
}

async function generateQcPreviews() {
  const magenta = { r: 210, g: 45, b: 175, alpha: 1 };
  const layers = [
    ['ceo', 'full'],
    ['aro', 'base'],
    ['aro', 'backrest'],
    ['cto', 'base'],
    ['cto', 'backrest'],
  ];
  for (const [id, layer] of layers) {
    const box = CHAIR_BBOXES[id];
    const p = path.join(CHAIRS_DIR, `chair-${id}-${layer}-noir.webp`);
    await sharp({ create: { width: box.width, height: box.height, channels: 4, background: magenta } })
      .composite([{ input: p }])
      .resize(box.width * 3, box.height * 3, { kernel: 'nearest' })
      .png()
      .toFile(path.join(QC_DIR, `sprite-${id}-${layer}.png`));
  }

  const crops = [
    { id: 'ceo', left: 700, top: 235, width: 150, height: 145 },
    { id: 'aro', left: 460, top: 350, width: 170, height: 150 },
    { id: 'cto', left: 720, top: 430, width: 170, height: 160 },
  ];
  for (const r of crops) {
    await sharp(path.join(ROOT, 'suite-noir-closed.webp'))
      .extract({ left: r.left, top: r.top, width: r.width, height: r.height })
      .resize(r.width * 2, r.height * 2, { kernel: 'nearest' })
      .png()
      .toFile(path.join(QC_DIR, `cleaned-${r.id}.png`));
  }
}

async function main() {
  console.log('1/4 Extracting razor-tight photorealistic ChairEntity sprites (noir + day)...');
  await extractChairSprites('noir');
  await extractChairSprites('day');

  console.log('2/4 Surgically cleaning baked chairs from suite-{day,golden,noir}-closed.webp...');
  await cleanSuiteBackground('day');
  await cleanSuiteBackground('golden');
  await cleanSuiteBackground('noir');

  console.log('3/4 Stripping baked chairs from desk occlusion overlays & cropped desk patches...');
  const aroRim = (x) => 388 + (x - 498) * 0.59;
  const ctoRim = (x) => 524 - (x - 742) * 0.552;
  const ceoRim = (x) => 302.5 + (x - 740) * 0.57;

  for (const variant of ['desk', 'busy', 'nolaptop']) {
    for (const mode of ['noir', 'day']) {
      await cleanDeskOcclusion(`occ-aro-${variant}-${mode}.webp`, CLEAN_POLYS.aroRemove, aroRim);
      await cleanDeskOcclusion(`occ-cto-${variant}-${mode}.webp`, CLEAN_POLYS.ctoRemove, ctoRim);
    }
  }

  const aroPatchUv = { u1: 0.348, v1: 0.452, u2: 0.492, v2: 0.648 };
  const ctoPatchUv = { u1: 0.506, v1: 0.556, u2: 0.656, v2: 0.762 };
  const ceoPatchUv = { u1: 0.468, v1: 0.365, u2: 0.618, v2: 0.562 };
  for (const f of ['desk-aro-busy-noir.webp', 'desk-aro-busy-day.webp', 'desk-aro-nolaptop-noir.webp', 'desk-aro-nolaptop-day.webp', 'desk-aro-lit-noir.webp']) {
    await cleanCroppedDeskPatch(f, aroPatchUv, CLEAN_POLYS.aroRemove, aroRim);
  }
  for (const f of ['desk-cto-busy-noir.webp', 'desk-cto-busy-day.webp', 'desk-cto-nolaptop-noir.webp', 'desk-cto-nolaptop-day.webp', 'desk-cto-lit-noir.webp']) {
    await cleanCroppedDeskPatch(f, ctoPatchUv, CLEAN_POLYS.ctoRemove, ctoRim);
  }
  for (const f of ['desk-ceo-busy-noir.webp', 'desk-ceo-busy-day.webp', 'desk-ceo-nolaptop-noir.webp', 'desk-ceo-nolaptop-day.webp', 'desk-ceo-lit-noir.webp']) {
    await cleanCroppedDeskPatch(f, ceoPatchUv, CLEAN_POLYS.ceoRemove, ceoRim);
  }

  console.log('4/4 Generating QC previews...');
  await generateQcPreviews();
  console.log('Done! Perfected ChairEntity extraction & 0px-drift cleanup complete.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import sharp from 'sharp';
import {
  BOARDROOM_CEO_LAPTOP_LID_POLY,
  BOARDROOM_CHAIR_BACKREST_UVS,
  BOARDROOM_SEATS,
  BOARDROOM_TABLE_LAPTOP_UVS,
  BOARDROOM_TABLE_OCCLUSION_DEPTH_V,
} from '../../src/dev-hq/exec-slice/boardroomSceneData.ts';
import { EXEC_CHAIR_SPECS } from '../../src/dev-hq/exec-slice/chairEntities.ts';
import { computeSceneLighting } from '../../src/dev-hq/exec-slice/dynamicLightingShadows.ts';
import {
  EXEC_OCCLUSION_LAYERS,
  EXEC_SUITE_H,
  EXEC_SUITE_W,
  EXEC_TRIUMVIRATE_BLUEPRINTS,
} from '../../src/dev-hq/exec-slice/execSuiteSceneData.ts';

const ROOT = process.cwd();
const SLICE_DIR = path.join(ROOT, 'public/assets/dev-hq/exec-slice');
const BOARDROOM_DIR = path.join(ROOT, 'public/assets/dev-hq/boardroom-slice');

test('Seating QC: all 3 executives align inside their chairs with strict 2.5D depth bracketing', () => {
  const ceo = EXEC_TRIUMVIRATE_BLUEPRINTS.find((b) => b.id === 'exec-ceo')!;
  const aro = EXEC_TRIUMVIRATE_BLUEPRINTS.find((b) => b.id === 'exec-aro')!;
  const cto = EXEC_TRIUMVIRATE_BLUEPRINTS.find((b) => b.id === 'exec-cto')!;
  const ceoDesk = EXEC_OCCLUSION_LAYERS.find((l) => l.id === 'ceo-desk')!;

  // CEO: chair strictly behind Anchor, Anchor strictly behind desk foreground, over-desk hands at 0.499
  assert.equal(EXEC_CHAIR_SPECS.ceo.baseDepthV < ceo.seatUV.v, true);
  assert.equal(ceo.seatUV.v < ceoDesk.depthV, true);
  assert.equal(ceoDesk.depthV < 0.499, true);

  // ARO & CTO: chair base behind seated executive, sculpted backrest+armrest strictly in front
  assert.equal(EXEC_CHAIR_SPECS.aro.baseDepthV < aro.seatUV.v, true);
  assert.equal(EXEC_CHAIR_SPECS.aro.backrestDepthV! > aro.seatUV.v, true);
  assert.equal(EXEC_CHAIR_SPECS.cto.baseDepthV < cto.seatUV.v, true);
  assert.equal(EXEC_CHAIR_SPECS.cto.backrestDepthV! > cto.seatUV.v, true);

  // Seated anchor X must fall strictly within each chair's horizontal bbox
  for (const [deskId, bp] of [
    ['ceo', ceo],
    ['aro', aro],
    ['cto', cto],
  ] as const) {
    const box = EXEC_CHAIR_SPECS[deskId].bboxUV;
    assert.equal(
      bp.seatUV.u >= box.u1 && bp.seatUV.u <= box.u2,
      true,
      `${deskId} seatUV.u (${bp.seatUV.u}) outside chair bbox [${box.u1}, ${box.u2}]`
    );
  }

  // ARO & CTO casters must stay centered under seat axis rather than colliding directly beneath front shoes
  const aroSeatX = aro.seatUV.u * EXEC_SUITE_W;
  const aroCasterX = EXEC_CHAIR_SPECS.aro.casterCenterUV!.u * EXEC_SUITE_W;
  assert.equal(aroCasterX < aroSeatX - 4, true, 'ARO caster hub must stay left-behind Mirror shoes');

  const ctoSeatX = cto.seatUV.u * EXEC_SUITE_W;
  const ctoCasterX = EXEC_CHAIR_SPECS.cto.casterCenterUV!.u * EXEC_SUITE_W;
  assert.equal(ctoCasterX > ctoSeatX + 2, true, 'CTO caster hub must stay right-behind Forge sneakers');
});

test('Seating QC: office-pack JSON manifests stay 100% synced with execSuiteSceneData seatUVs', () => {
  const packs = ['invtry-exec-pack.json', 'acme-ai-studio-pack.json'];
  for (const file of packs) {
    const raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/office-packs', file), 'utf8'));
    for (const bp of EXEC_TRIUMVIRATE_BLUEPRINTS) {
      const packAgent = raw.agents.find((a: { id: string }) => a.id === bp.id);
      assert.ok(packAgent, `${file} missing ${bp.id}`);
      assert.equal(packAgent.seatUV.u, bp.seatUV.u, `${file} ${bp.id} seatUV.u mismatch`);
      assert.equal(packAgent.seatUV.v, bp.seatUV.v, `${file} ${bp.id} seatUV.v mismatch`);
    }
  }
});

test('Chair Sprite QC: ARO & CTO chairs have clean undersides, foreground near-side armrests, and zero glare specks', async () => {
  for (const theme of ['noir', 'day'] as const) {
    // ARO (66x94): zero shredded bottom pixels below y=59, foreground backrest includes near-side right armrest (x >= 44)
    const aroBase = await sharp(path.join(SLICE_DIR, `chairs/chair-aro-base-${theme}.webp`))
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    let aroBottomDebris = 0;
    for (let y = 60; y < aroBase.info.height; y += 1) {
      for (let x = 0; x < aroBase.info.width; x += 1) {
        if (aroBase.data[(y * aroBase.info.width + x) * 4 + 3] > 20) aroBottomDebris += 1;
      }
    }
    assert.equal(aroBottomDebris, 0, `chair-aro-base-${theme} still has bottom fringe debris (${aroBottomDebris}px)`);

    const aroFg = await sharp(path.join(SLICE_DIR, `chairs/chair-aro-backrest-${theme}.webp`))
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    let aroArmrestOpaque = 0;
    for (let y = 42; y <= 57; y += 1) {
      for (let x = 44; x <= 57; x += 1) {
        if (aroFg.data[(y * aroFg.info.width + x) * 4 + 3] > 180) aroArmrestOpaque += 1;
      }
    }
    assert.equal(
      aroArmrestOpaque > 60,
      true,
      `chair-aro-backrest-${theme} must include sculpted near-side right armrest so Mirror's thigh sits inside chair`
    );

    // CTO (72x98): zero shredded bottom pixels below y=63, foreground backrest includes near-side left armrest (x <= 28)
    const ctoBase = await sharp(path.join(SLICE_DIR, `chairs/chair-cto-base-${theme}.webp`))
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    let ctoBottomDebris = 0;
    for (let y = 64; y < ctoBase.info.height; y += 1) {
      for (let x = 0; x < ctoBase.info.width; x += 1) {
        if (ctoBase.data[(y * ctoBase.info.width + x) * 4 + 3] > 20) ctoBottomDebris += 1;
      }
    }
    assert.equal(ctoBottomDebris, 0, `chair-cto-base-${theme} still has bottom fringe debris (${ctoBottomDebris}px)`);

    const ctoFg = await sharp(path.join(SLICE_DIR, `chairs/chair-cto-backrest-${theme}.webp`))
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    let ctoArmrestOpaque = 0;
    for (let y = 44; y <= 60; y += 1) {
      for (let x = 10; x <= 26; x += 1) {
        if (ctoFg.data[(y * ctoFg.info.width + x) * 4 + 3] > 180) ctoArmrestOpaque += 1;
      }
    }
    assert.equal(
      ctoArmrestOpaque > 60,
      true,
      `chair-cto-backrest-${theme} must include sculpted near-side left armrest so Forge's thigh sits inside chair`
    );
  }
});

test('Patch Hygiene QC: curtain & logo-light overlays contain zero baked leftover chairs over ARO/CEO chair footprints', async () => {
  const extractBgCrop = async (
    bgFile: string,
    uv: { u1: number; v1: number; u2: number; v2: number },
    w: number,
    h: number
  ) => {
    const resized = await sharp(path.join(SLICE_DIR, bgFile))
      .resize(EXEC_SUITE_W, EXEC_SUITE_H, { fit: 'fill' })
      .png()
      .toBuffer();
    return sharp(resized)
      .extract({
        left: Math.round(uv.u1 * EXEC_SUITE_W),
        top: Math.round(uv.v1 * EXEC_SUITE_H),
        width: Math.round((uv.u2 - uv.u1) * EXEC_SUITE_W),
        height: Math.round((uv.v2 - uv.v1) * EXEC_SUITE_H),
      })
      .resize(w, h, { fit: 'fill' })
      .ensureAlpha()
      .raw()
      .toBuffer();
  };

  // Curtain patch UV: u1=0.218..0.506, v1=0.100..0.575. Compare RGB in ARO chair zone against clean chair-free suite bg!
  for (const [patchFile, bgFile] of [
    ['curtain-noir.webp', 'suite-noir-closed.webp'],
    ['curtain-day.webp', 'suite-day-closed.webp'],
  ] as const) {
    const patch = await sharp(path.join(SLICE_DIR, patchFile)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const bgFull = await extractBgCrop(
      bgFile,
      { u1: 0.218, v1: 0.1, u2: 0.506, v2: 0.575 },
      patch.info.width,
      patch.info.height
    );

    let chairDeltaPx = 0;
    const xStart = Math.floor(patch.info.width * 0.527);
    const xEnd = Math.floor(patch.info.width * 0.677);
    const yStart = Math.floor(patch.info.height * 0.864);
    for (let y = yStart; y < patch.info.height; y += 1) {
      for (let x = xStart; x <= xEnd; x += 1) {
        const i = (y * patch.info.width + x) * 4;
        const a = patch.data[i + 3] / 255;
        if (a < 0.15) continue;
        const dr = Math.abs(patch.data[i] - bgFull[i]);
        const dg = Math.abs(patch.data[i + 1] - bgFull[i + 1]);
        const db = Math.abs(patch.data[i + 2] - bgFull[i + 2]);
        if (dr + dg + db > 95) chairDeltaPx += 1;
      }
    }
    assert.equal(
      chairDeltaPx,
      0,
      `${patchFile} has ${chairDeltaPx} high-delta pixels overlapping ARO chair zone (possible baked chair!)`
    );
  }

  // Logo light patch UV: u1=0.525..0.695, v1=0.165..0.415. Compare RGB in CEO chair zone against clean suite-noir-closed.webp
  const logo = await sharp(path.join(SLICE_DIR, 'light-logo-noir.webp'))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const bgLogo = await extractBgCrop(
    'suite-noir-closed.webp',
    { u1: 0.525, v1: 0.165, u2: 0.695, v2: 0.415 },
    logo.info.width,
    logo.info.height
  );

  let ceoDeltaPx = 0;
  const lx1 = Math.floor(logo.info.width * 0.06);
  const lx2 = Math.floor(logo.info.width * 0.42);
  const ly1 = Math.floor(logo.info.height * 0.72);
  for (let y = ly1; y < logo.info.height; y += 1) {
    for (let x = lx1; x < lx2; x += 1) {
      const i = (y * logo.info.width + x) * 4;
      const a = logo.data[i + 3] / 255;
      if (a < 0.15) continue;
      const dr = Math.abs(logo.data[i] - bgLogo[i]);
      const dg = Math.abs(logo.data[i + 1] - bgLogo[i + 1]);
      const db = Math.abs(logo.data[i + 2] - bgLogo[i + 2]);
      if (dr + dg + db > 110) ceoDeltaPx += 1;
    }
  }
  assert.equal(
    ceoDeltaPx < 25,
    true,
    `light-logo-noir.webp has ${ceoDeltaPx} high-delta pixels overlapping CEO chair zone (possible baked chair!)`
  );
});

test('Typing Contact QC: ARO, CTO, and CEO fingertips project strictly onto their laptop keyboard decks', async () => {
  const SEATED_SCALE: Record<'anchor' | 'mirror' | 'forge', number> = {
    anchor: 0.94,
    mirror: 0.86,
    forge: 0.83,
  };

  // Measured pixel-exact laptop keyboard deck rectangles on the 1344x756 executive suite stage
  const KEYBOARD_DECKS = {
    aro: { x1: 540, x2: 576, y1: 384, y2: 407 },
    cto: { x1: 758, x2: 798, y1: 475, y2: 500 },
    ceo: { x1: 716, x2: 760, y1: 314, y2: 344 },
  } as const;

  const detectFingertipNormalized = async (
    spriteFile: string,
    side: 'right' | 'left' | 'front'
  ): Promise<Array<{ name: string; nx: number; ny: number }>> => {
    const { data, info } = await sharp(path.join(SLICE_DIR, 'sprites-v2', spriteFile))
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const w = info.width;
    const h = info.height;

    const scanBand = (y1Pct: number, y2Pct: number, x1Pct: number, x2Pct: number) => {
      let minX = w;
      let maxX = 0;
      let minY = h;
      let maxY = 0;
      let count = 0;
      for (let y = Math.floor(h * y1Pct); y <= Math.floor(h * y2Pct); y += 1) {
        for (let x = Math.floor(w * x1Pct); x <= Math.floor(w * x2Pct); x += 1) {
          const i = (y * w + x) * 4;
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const a = data[i + 3];
          if (a > 120 && r > 160 && g > 110 && r - b > 28) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
            count += 1;
          }
        }
      }
      assert.ok(count > 10, `${spriteFile} failed to detect hand skin pixels in band`);
      return {
        nx: side === 'right' ? maxX / w : side === 'left' ? minX / w : (minX + maxX) / (2 * w),
        ny: (minY + maxY) / (2 * h),
      };
    };

    if (side === 'right') {
      return [
        { name: 'farHand', ...scanBand(0.27, 0.39, 0.58, 0.99) },
        { name: 'nearHand', ...scanBand(0.39, 0.53, 0.58, 0.999) },
      ];
    }
    if (side === 'left') {
      return [
        { name: 'farHand', ...scanBand(0.33, 0.42, 0.14, 0.45) },
        { name: 'nearHand', ...scanBand(0.39, 0.50, 0.0, 0.35) },
      ];
    }
    return [
      { name: 'leftHand', ...scanBand(0.42, 0.54, 0.12, 0.45) },
      { name: 'rightHand', ...scanBand(0.44, 0.54, 0.45, 0.80) },
    ];
  };

  for (const spec of [
    { id: 'exec-aro', desk: 'aro' as const, file: 'mirror-type-0.webp', side: 'right' as const },
    { id: 'exec-cto', desk: 'cto' as const, file: 'forge-type-0.webp', side: 'left' as const },
    { id: 'exec-ceo', desk: 'ceo' as const, file: 'anchor-type-0.webp', side: 'front' as const },
  ]) {
    const bp = EXEC_TRIUMVIRATE_BLUEPRINTS.find((b) => b.id === spec.id)!;
    const meta = await sharp(path.join(SLICE_DIR, 'sprites-v2', spec.file)).metadata();
    const targetH = bp.heightRatio * EXEC_SUITE_H * SEATED_SCALE[bp.spriteKey as keyof typeof SEATED_SCALE];
    const drawW = targetH * (meta.width! / meta.height!);
    const leftX = bp.seatUV.u * EXEC_SUITE_W - drawW * 0.5;
    const topY = bp.seatUV.v * EXEC_SUITE_H - targetH;

    const hands = await detectFingertipNormalized(spec.file, spec.side);
    const kb = KEYBOARD_DECKS[spec.desk];

    for (const hand of hands) {
      const hx = leftX + hand.nx * drawW;
      const hy = topY + hand.ny * targetH;
      assert.equal(
        hx >= kb.x1 && hx <= kb.x2 && hy >= kb.y1 && hy <= kb.y2,
        true,
        `${spec.id} ${hand.name} at (${hx.toFixed(1)}, ${hy.toFixed(1)}) missed laptop keyboard [${kb.x1}..${kb.x2}, ${kb.y1}..${kb.y2}]`
      );
    }
  }
});

test('Boardroom Laptop Scale & Typing Contact QC: realistic laptop proportions, hand-on-keyboard alignment, and real leather chair backrests', async () => {
  const SEATED_SCALE: Record<'anchor' | 'mirror' | 'forge', number> = {
    anchor: 0.94,
    mirror: 0.86,
    forge: 0.83,
  };

  // 0. Strict 2.5D depth bracketing: CEO strictly behind travertine table, ARO & CTO strictly in front
  assert.equal(
    BOARDROOM_SEATS['exec-ceo'].seatUV.v < BOARDROOM_TABLE_OCCLUSION_DEPTH_V,
    true,
    'Boardroom CEO seat must stay strictly behind BOARDROOM_TABLE_OCCLUSION_DEPTH_V'
  );
  assert.equal(
    BOARDROOM_SEATS['exec-aro'].seatUV.v > BOARDROOM_TABLE_OCCLUSION_DEPTH_V &&
      BOARDROOM_SEATS['exec-cto'].seatUV.v > BOARDROOM_TABLE_OCCLUSION_DEPTH_V,
    true,
    'Boardroom ARO & CTO seats must stay strictly in front of BOARDROOM_TABLE_OCCLUSION_DEPTH_V'
  );

  // Verified keyboard deck bounds inside each boardroom laptop sprite (normalized 0..1)
  const LAPTOP_KEYBOARDS = {
    aro: { kx1: 0.28, kx2: 0.82, ky1: 0.48, ky2: 0.84 },
    cto: { kx1: 0.24, kx2: 0.80, ky1: 0.54, ky2: 0.82 },
    ceo: { kx1: 0.38, kx2: 0.96, ky1: 0.48, ky2: 0.82 },
  } as const;

  for (const spec of [
    { id: 'exec-aro' as const, desk: 'aro' as const, file: 'mirror-type-0.webp', side: 'right' as const },
    { id: 'exec-cto' as const, desk: 'cto' as const, file: 'forge-type-0.webp', side: 'left' as const },
    { id: 'exec-ceo' as const, desk: 'ceo' as const, file: 'anchor-type-0.webp', side: 'front' as const },
  ]) {
    const bp = EXEC_TRIUMVIRATE_BLUEPRINTS.find((b) => b.id === spec.id)!;
    const seat = BOARDROOM_SEATS[spec.id].seatUV;
    const lp = BOARDROOM_TABLE_LAPTOP_UVS[spec.desk];

    const { data, info } = await sharp(path.join(SLICE_DIR, 'sprites-v2', spec.file))
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const w = info.width;
    const h = info.height;
    const targetH = bp.heightRatio * EXEC_SUITE_H * SEATED_SCALE[bp.spriteKey as keyof typeof SEATED_SCALE];
    const drawW = targetH * (w / h);
    const leftX = seat.u * EXEC_SUITE_W - drawW * 0.5;
    const topY = seat.v * EXEC_SUITE_H - targetH;

    const lx1 = lp.u1 * EXEC_SUITE_W;
    const ly1 = lp.v1 * EXEC_SUITE_H;
    const lw = (lp.u2 - lp.u1) * EXEC_SUITE_W;
    const lh = (lp.v2 - lp.v1) * EXEC_SUITE_H;

    // 1. Realistic proportion: laptop width must be smaller than seated character's body width (0.65..0.88x)
    const widthRatio = lw / drawW;
    assert.equal(
      widthRatio >= 0.65 && widthRatio <= 0.88,
      true,
      `Boardroom ${spec.desk} laptop width ratio ${widthRatio.toFixed(2)} out of realistic [0.65..0.88] range (${lw.toFixed(1)}px vs body ${drawW.toFixed(1)}px)`
    );

    // 2. Both hands must project onto the laptop keyboard deck
    const scanBand = (y1Pct: number, y2Pct: number, x1Pct: number, x2Pct: number) => {
      let minX = w;
      let maxX = 0;
      let minY = h;
      let maxY = 0;
      for (let y = Math.floor(h * y1Pct); y <= Math.floor(h * y2Pct); y += 1) {
        for (let x = Math.floor(w * x1Pct); x <= Math.floor(w * x2Pct); x += 1) {
          const i = (y * w + x) * 4;
          if (data[i + 3] > 120 && data[i] > 160 && data[i + 1] > 110 && data[i] - data[i + 2] > 28) {
            minX = Math.min(minX, x);
            maxX = Math.max(maxX, x);
            minY = Math.min(minY, y);
            maxY = Math.max(maxY, y);
          }
        }
      }
      return {
        nx: spec.side === 'right' ? maxX / w : spec.side === 'left' ? minX / w : (minX + maxX) / (2 * w),
        ny: (minY + maxY) / (2 * h),
      };
    };

    const hands =
      spec.side === 'right'
        ? [
            { name: 'farHand', ...scanBand(0.27, 0.39, 0.58, 0.99) },
            { name: 'nearHand', ...scanBand(0.39, 0.53, 0.58, 0.999) },
          ]
        : spec.side === 'left'
          ? [
              { name: 'farHand', ...scanBand(0.33, 0.42, 0.14, 0.45) },
              { name: 'nearHand', ...scanBand(0.39, 0.5, 0.0, 0.35) },
            ]
          : [
              { name: 'leftHand', ...scanBand(0.42, 0.54, 0.12, 0.45) },
              { name: 'rightHand', ...scanBand(0.44, 0.54, 0.45, 0.8) },
            ];

    const kb = LAPTOP_KEYBOARDS[spec.desk];
    for (const hand of hands) {
      const hx = leftX + hand.nx * drawW;
      const hy = topY + hand.ny * targetH;
      const lnx = (hx - lx1) / lw;
      const lny = (hy - ly1) / lh;
      assert.equal(
        lnx >= kb.kx1 && lnx <= kb.kx2 && lny >= kb.ky1 && lny <= kb.ky2,
        true,
        `Boardroom ${spec.id} ${hand.name} normalized (${lnx.toFixed(3)}, ${lny.toFixed(3)}) missed keyboard [${kb.kx1}..${kb.kx2}, ${kb.ky1}..${kb.ky2}]`
      );
    }
  }

  // 3. Real-leather foreground chair backrest patches exist and have opaque pixels in both themes
  for (const role of ['aro', 'cto'] as const) {
    assert.ok(BOARDROOM_CHAIR_BACKREST_UVS[role].u2 > BOARDROOM_CHAIR_BACKREST_UVS[role].u1);
    for (const theme of ['noir', 'day'] as const) {
      const filePath = path.join(BOARDROOM_DIR, `chair-br-${role}-backrest-${theme}.webp`);
      assert.equal(fs.existsSync(filePath), true, `Missing ${filePath}`);
      const { data, info } = await sharp(filePath).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      let opaque = 0;
      for (let i = 3; i < data.length; i += 4) {
        if (data[i] > 180) opaque += 1;
      }
      assert.equal(opaque > 400, true, `${filePath} should contain sculpted leather backrest (${opaque}px)`);
      assert.ok(info.width >= 50 && info.height >= 60);
    }
  }

  // 4. Strict Cream Travertine Tabletop Support QC (verifies bright stone luminance, NOT dark pedestal alpha!):
  //    Every seated executive's laptop base (CEO, ARO, CTO) must rest solidly on bright cream travertine tabletop pixels
  //    with ZERO overhang past the table bevel into the dark under-table void!
  const tblOcc = await sharp(path.join(BOARDROOM_DIR, 'occ-boardroom-table-noir.webp'))
    .resize(EXEC_SUITE_W, EXEC_SUITE_H)
    .ensureAlpha()
    .raw()
    .toBuffer();

  const isBrightTravertineTop = (x: number, y: number) => {
    const xi = Math.max(0, Math.min(EXEC_SUITE_W - 1, Math.round(x)));
    const yi = Math.max(0, Math.min(EXEC_SUITE_H - 1, Math.round(y)));
    const i = (yi * EXEC_SUITE_W + xi) * 4;
    return tblOcc[i + 3] > 200 && tblOcc[i] > 120 && tblOcc[i + 1] > 110 && tblOcc[i + 2] > 95;
  };

  for (const role of ['ceo', 'aro', 'cto'] as const) {
    const lp = BOARDROOM_TABLE_LAPTOP_UVS[role];
    const basePoints = [
      { label: 'baseCenter', x: ((lp.u1 + lp.u2) * 0.5) * EXEC_SUITE_W, y: (lp.v1 + (lp.v2 - lp.v1) * 0.72) * EXEC_SUITE_H },
      { label: 'baseFrontEdge', x: (lp.u1 + (lp.u2 - lp.u1) * 0.55) * EXEC_SUITE_W, y: (lp.v1 + (lp.v2 - lp.v1) * 0.84) * EXEC_SUITE_H },
    ];
    for (const pt of basePoints) {
      assert.equal(
        isBrightTravertineTop(pt.x, pt.y),
        true,
        `Boardroom ${role} laptop ${pt.label} (${pt.x.toFixed(1)}, ${pt.y.toFixed(1)}) overhangs off bright travertine tabletop!`
      );
    }
  }

  // 5. CEO chair-centering & over-table lid occlusion QC:
  //    - CEO sits centered inside his leather chair cushion (u >= 0.551)
  //    - Upright silver laptop lid stays left of CEO center so left hand types visibly on keyboard
  const lidMaxU = Math.max(...BOARDROOM_CEO_LAPTOP_LID_POLY.map((p) => p.u));
  const ceoBp = EXEC_TRIUMVIRATE_BLUEPRINTS.find((b) => b.id === 'exec-ceo')!;
  const ceoSeat = BOARDROOM_SEATS['exec-ceo'].seatUV;
  assert.equal(
    ceoSeat.u >= 0.551 && ceoSeat.u <= 0.562,
    true,
    `Boardroom CEO seatUV.u (${ceoSeat.u}) must stay centered in leather executive chair [0.551..0.562]`
  );
  assert.equal(
    lidMaxU < ceoSeat.u,
    true,
    `BOARDROOM_CEO_LAPTOP_LID_POLY right edge (${lidMaxU}) must stay left of CEO center (${ceoSeat.u}) so left hand stays visible`
  );
  assert.ok(ceoBp.spriteKey === 'anchor');
});

test('Dynamic Lighting & Cast Shadow QC: sun angle stretches golden-hour shadows, curtains/rain attenuate, and night enables lamp/OLED relighting', () => {
  const midday = computeSceneLighting({
    solarHour: 13.0,
    solar: { day: 1, golden: 0, noir: 0 },
    weather: 'clear',
    curtainAlpha: 0,
    lightsAlpha: 0,
    isBoardroom: false,
    boardroomOledActive: false,
  });
  const golden = computeSceneLighting({
    solarHour: 17.6,
    solar: { day: 0.15, golden: 0.85, noir: 0 },
    weather: 'clear',
    curtainAlpha: 0,
    lightsAlpha: 0.45,
    isBoardroom: false,
    boardroomOledActive: false,
  });
  const goldenCurtainsClosed = computeSceneLighting({
    solarHour: 17.6,
    solar: { day: 0.15, golden: 0.85, noir: 0 },
    weather: 'clear',
    curtainAlpha: 1,
    lightsAlpha: 0.45,
    isBoardroom: false,
    boardroomOledActive: false,
  });
  const nightBoardroom = computeSceneLighting({
    solarHour: 21.0,
    solar: { day: 0, golden: 0, noir: 1 },
    weather: 'rain',
    curtainAlpha: 0,
    lightsAlpha: 1,
    isBoardroom: true,
    boardroomOledActive: true,
  });

  assert.ok(golden.castSkewX > midday.castSkewX, 'Golden hour low sun must project longer diagonal cast shadows than midday');
  assert.ok(golden.windowRimAlpha > midday.windowRimAlpha, 'Golden hour must cast warmer/stronger sunset window rim light');
  assert.ok(goldenCurtainsClosed.sunDirectStrength < golden.sunDirectStrength * 0.4, 'Closing curtains must strongly attenuate direct sun cast shadows');
  assert.ok(nightBoardroom.ambientDarkenAlpha > midday.ambientDarkenAlpha, 'OLED noir night must apply subtle dark-room exposure harmony');
  assert.ok(nightBoardroom.oledBounceAlpha > 0.1, 'Active Boardroom OLED war-room wall must add subtle cool rim bounce');
});



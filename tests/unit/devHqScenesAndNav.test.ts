import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, test } from 'node:test';
import sharp from 'sharp';
import * as life from '../../src/dev-hq/exec-slice/execAutonomousLife.ts';
import { shouldDisableAutoBrainPolling } from '../../src/dev-hq/exec-slice/execBrainGuard.ts';
import * as sc from '../../src/dev-hq/exec-slice/execSuiteSceneData.ts';
import { drawSpriteFrame } from '../../src/dev-hq/exec-slice/staffGait.ts';
import { hasPortraitAsset, KNOWN_PORTRAIT_SLUGS } from '../../src/dev-hq/officeStageAssets.ts';

const ROOT = path.resolve(import.meta.dirname, '../..');
const SLICE_DIR = path.join(ROOT, 'public/assets/dev-hq/exec-slice');
const ENV = { weather: 'clear' as const, solarHour: 14, curtainsClosed: false, setCurtainsClosed() {}, pushLog() {} };
describe('/dev executive suite & /hq regression guards', () => {
  it('recognizes only the 16 real portrait assets so brand/system labels do not trigger 404 image requests', () => {
    assert.equal(KNOWN_PORTRAIT_SLUGS.size, 16);
    const cases: readonly [string, boolean][] = [
      ['Anchor', true], ['Mirror', true], ['Forge', true], ['Pulse', true],
      ['iNVTRY', false], ['System', false], ['', false],
    ];
    for (const [label, ok] of cases) assert.equal(hasPortraitAsset(label), ok, label);
  });
  it('halts automatic /think polling when production bridge is fail-closed or unauthorized, while keeping transient errors retryable', () => {
    const cases: readonly [number, string | undefined, boolean][] = [
      [503, 'OFFICE_PLATFORM_KEYS_NOT_CONFIGURED', true], [503, 'GEMINI_API_KEY_MISSING', true],
      [401, undefined, true], [403, undefined, true],
      [429, 'BRAIN_RATE_LIMITED', false], [502, 'UPSTREAM_ERROR', false], [500, undefined, false],
    ];
    for (const [status, code, stop] of cases) assert.equal(shouldDisableAutoBrainPolling(status, code), stop);
  });
});
test('shows the real time, not the scene lighting hour', () => {
  const vm = fs.readFileSync(path.join(ROOT, 'src/dev-hq/exec-slice/execSliceViewModel.ts'), 'utf8');
  assert.match(vm, /const hourDisplay = formatHqClock\(nowMs, pack\.tenant\.cityKey\)/);
  assert.match(vm, /timeZone: 'Asia\/Seoul'/);
});
test('disconnected rooms cannot be crossed, including diagonal corners', () => {
  const diag = { cols: 2, rows: 2, cells: Uint8Array.of(1, 0, 0, 1) };
  assert.deepEqual(sc.findWalkmaskPath(diag, { u: 0.1, v: 0.1 }, { u: 0.9, v: 0.9 }), []);
  const blocked = { cols: 2, rows: 2, cells: Uint8Array.of(0, 0, 0, 1) };
  const safe = sc.findWalkmaskPath(blocked, { u: 0.1, v: 0.1 }, { u: 0.2, v: 0.2 });
  assert.ok(safe.length > 0 && safe.every((p) => sc.isGridCellWalkable(blocked, p.u, p.v)));
  const [ag] = life.createInitialExecutiveAgents(10);
  const before = structuredClone(ag);
  life.dispatchExecutiveAction(ag, { ...diag, cells: new Uint8Array(4) }, { u: 0.9, v: 0.9 }, 'ESPRESSO', '', '');
  assert.deepEqual(ag, before);
  const grid = sc.buildSuiteWalkmaskGrid();
  life.dispatchExecutiveAction(ag, grid, sc.EXEC_ESPRESSO_SPOT_UV, 'ESPRESSO', '', '');
  const { u, v } = ag;
  life.stepExecutiveAutonomousLife([ag], { ...grid, cells: new Uint8Array(grid.cells.length) }, 1, ENV);
  assert.deepEqual([ag.u, ag.v, ag.activity], [u, v, 'ACTIVITY']);
});
test('Patch Hygiene QC: curtain & logo-light overlays contain zero baked leftover chairs over ARO/CEO chair footprints', async () => {
  const checks = [
    ['curtain-noir.webp', 'suite-noir-closed.webp', { u1: 0.218, v1: 0.1, u2: 0.506, v2: 0.575 }, 0.527, 0.677, 0.864, 95, 0, 1],
    ['curtain-day.webp', 'suite-day-closed.webp', { u1: 0.218, v1: 0.1, u2: 0.506, v2: 0.575 }, 0.527, 0.677, 0.864, 95, 0, 1],
    ['light-logo-noir.webp', 'suite-noir-closed.webp', { u1: 0.525, v1: 0.165, u2: 0.695, v2: 0.415 }, 0.06, 0.42, 0.72, 110, 24, 0],
  ] as const;
  for (const [patchFile, bgFile, uv, x1r, x2r, y1r, maxSum, maxBad, inc] of checks) {
    const patch = await sharp(path.join(SLICE_DIR, patchFile)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const { width: w, height: h } = patch.info;
    const full = await sharp(path.join(SLICE_DIR, bgFile)).resize(sc.EXEC_SUITE_W, sc.EXEC_SUITE_H, { fit: 'fill' }).png().toBuffer();
    const box = {
      left: Math.round(uv.u1 * sc.EXEC_SUITE_W), top: Math.round(uv.v1 * sc.EXEC_SUITE_H),
      width: Math.round((uv.u2 - uv.u1) * sc.EXEC_SUITE_W), height: Math.round((uv.v2 - uv.v1) * sc.EXEC_SUITE_H),
    };
    const bg = await sharp(full).extract(box).resize(w, h, { fit: 'fill' }).ensureAlpha().raw().toBuffer();
    let bad = 0;
    for (let y = Math.floor(h * y1r); y < h; y += 1) {
      for (let x = Math.floor(w * x1r); x < Math.floor(w * x2r) + inc; x += 1) {
        const i = (y * w + x) * 4;
        const delta = Math.abs(patch.data[i] - bg[i]) + Math.abs(patch.data[i + 1] - bg[i + 1]) + Math.abs(patch.data[i + 2] - bg[i + 2]);
        if (patch.data[i + 3] / 255 >= 0.15 && delta > maxSum) bad += 1;
      }
    }
    assert.ok(bad <= maxBad, `${patchFile}: ${bad}`);
  }
});
test('drawSpriteFrame slices 4x4 gait sheet cells by 4 columns and rows', () => {
  const calls: unknown[][] = [];
  const ctx = { drawImage: (...args: unknown[]) => { calls.push(args); } } as unknown as CanvasRenderingContext2D;
  const img = { naturalWidth: 400, naturalHeight: 800 } as unknown as HTMLImageElement;
  drawSpriteFrame(ctx, img, 'staff:forge:9', 10, 20, 30, 40);
  assert.deepEqual(calls, [[img, 100, 400, 100, 200, 10, 20, 30, 40]]);
});

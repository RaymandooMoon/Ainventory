import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import * as THREE from 'three';
import {
  MARBLE_WELL_DEPTH_PER_SINK,
  applyClothCameraAspect,
  applyClothCameraPose,
  applyClothMeshPose,
  evalAmbientSilkZ,
  evalMarbleWellAxisPoint,
  evalSilkAmbient,
  marbleDrawnWorldRadius,
  marbleRadiusForAspect,
  marbleWorldToUvU,
  marbleWorldToUvV,
  ndcRayInClothLocal,
  remapUvUForAspect,
  solveMarbleClothAnchor,
  type MarbleClothAnchorOut,
} from '../../src/components/auth/marbleClothAnchor.ts';

const repoRoot = path.resolve(import.meta.dirname, '../..');
const sceneSource = fs.readFileSync(
  path.join(repoRoot, 'src/components/auth/loginThreeScenes.ts'),
  'utf8'
);

const VIEWPORTS = [
  [1600, 950],
  [1280, 800],
  [390, 844],
  [360, 740],
] as const;

// 구슬 자리(화면 UV). 0.28은 지금 쉬는 자리, 0.36은 예전에 쉬던 자리예요.
const MARBLE_UVS = [
  [0.5, 0.28],
  [0.5, 0.297],
  [0.5, 0.36],
  [0.12, 0.8],
  [0.88, 0.2],
  [0.3, 0.55],
  [0.75, 0.7],
] as const;

const TIMES = [0, 0.4, 2.1, 7.7, 31.3];
const PRESSES = [1.3, 0.88, 1.62, 0.45];

interface Stage {
  readonly cam: THREE.PerspectiveCamera;
  readonly mesh: THREE.Object3D;
  readonly inv: THREE.Matrix4;
  width: number;
  height: number;
}

function createStage(width: number, height: number): Stage {
  const cam = new THREE.PerspectiveCamera(42, width / height, 0.1, 40);
  const mesh = new THREE.Object3D();
  applyClothMeshPose(mesh);
  mesh.updateMatrixWorld();
  const stage: Stage = { cam, mesh, inv: new THREE.Matrix4(), width, height };
  resizeStage(stage, width, height);
  return stage;
}

function resizeStage(stage: Stage, width: number, height: number): void {
  stage.width = width;
  stage.height = height;
  applyClothCameraAspect(stage.cam, width / height);
}

const origin = new THREE.Vector3();
const dir = new THREE.Vector3();
const axisPt = new THREE.Vector3();

/** 장면이 매 프레임 하는 순서 그대로: 카메라 자리 → 시선 → 우물 중심. */
function solveFor(
  stage: Stage,
  u: number,
  v: number,
  t: number,
  energy: number,
  press: number,
  authBlend: number,
  ptrX: number,
  ptrY: number,
  out: MarbleClothAnchorOut
): boolean {
  applyClothCameraPose(stage.cam, authBlend, ptrX, ptrY);
  stage.inv.copy(stage.mesh.matrixWorld).invert();
  ndcRayInClothLocal(u * 2 - 1, v * 2 - 1, stage.cam, stage.inv, origin, dir);
  return solveMarbleClothAnchor(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, t, energy, press, out);
}

/** 평평한 천(z = 0)과 만나는 점을 그대로 쓰던 예전 계산이에요. */
function solveFlatPlane(out: MarbleClothAnchorOut): void {
  const tHit = -origin.z / dir.z;
  out.x = origin.x + dir.x * tHit;
  out.y = origin.y + dir.y * tHit;
  out.shearX = 0;
  out.shearY = 0;
  out.shiftX = 0;
  out.shiftY = 0;
}

/** 우물 축 위의 한 점이 화면에서 구슬 중심과 몇 px 떨어졌는지예요. */
function axisOffsetPx(
  stage: Stage,
  anchor: MarbleClothAnchorOut,
  depth: number,
  u: number,
  v: number,
  t: number,
  energy: number,
  press: number
): number {
  evalMarbleWellAxisPoint(anchor, depth, t, energy, press, axisPt);
  axisPt.applyMatrix4(stage.mesh.matrixWorld).project(stage.cam);
  const dx = ((axisPt.x * 0.5 + 0.5) - u) * stage.width;
  const dy = ((axisPt.y * 0.5 + 0.5) - v) * stage.height;
  return Math.hypot(dx, dy);
}

function marbleRadiusPx(stage: Stage, sink: number): number {
  const aspect = stage.width / stage.height;
  return marbleDrawnWorldRadius(marbleRadiusForAspect(aspect), sink) * (stage.height / 2);
}

describe('marble hollow, ring and wake stay centred on the marble on screen', () => {
  it('the hollow (rim, middle, bottom) projects onto the marble within a quarter of its radius', () => {
    const anchor: MarbleClothAnchorOut = { x: 0, y: 0, shearX: 0, shearY: 0, shiftX: 0, shiftY: 0 };
    let worst = 0;
    for (const [w, h] of VIEWPORTS) {
      const stage = createStage(w, h);
      for (const [u, v] of MARBLE_UVS) {
        for (const t of TIMES) {
          for (const press of PRESSES) {
            for (const [authBlend, ptrX, ptrY] of [
              [0, 0, 0],
              [0, 0.7, -0.5],
              [1, -0.6, 0.4],
            ] as const) {
              const energy = 1.0 - authBlend * 0.26;
              assert.ok(solveFor(stage, u, v, t, energy, press, authBlend, ptrX, ptrY, anchor));
              const limit = marbleRadiusPx(stage, press) / 4;
              for (const depth of [0, 0.5, 1]) {
                const off = axisOffsetPx(stage, anchor, depth, u, v, t, energy, press);
                worst = Math.max(worst, off / limit);
                assert.ok(
                  off <= limit,
                  `${w}x${h} uv(${u},${v}) t=${t} press=${press} depth=${depth}: ${off.toFixed(2)}px > ${limit.toFixed(2)}px`
                );
              }
            }
          }
        }
      }
    }
    assert.ok(worst < 1);
  });

  it('stays centred after a resize of the same stage', () => {
    const anchor: MarbleClothAnchorOut = { x: 0, y: 0, shearX: 0, shearY: 0, shiftX: 0, shiftY: 0 };
    const stage = createStage(1600, 950);
    for (const [w, h] of [
      [390, 844],
      [1280, 800],
      [360, 740],
      [1600, 950],
    ] as const) {
      resizeStage(stage, w, h);
      for (const [u, v] of MARBLE_UVS) {
        assert.ok(solveFor(stage, u, v, 3.3, 1, 1.3, 0, 0, 0, anchor));
        const limit = marbleRadiusPx(stage, 1.3) / 4;
        for (const depth of [0, 0.5, 1]) {
          const off = axisOffsetPx(stage, anchor, depth, u, v, 3.3, 1, 1.3);
          assert.ok(off <= limit, `${w}x${h} uv(${u},${v}) depth=${depth}: ${off.toFixed(2)}px`);
        }
      }
    }
  });

  it('the old flat-plane anchor misses the marble (the fault this guards against)', () => {
    const anchor: MarbleClothAnchorOut = { x: 0, y: 0, shearX: 0, shearY: 0, shiftX: 0, shiftY: 0 };
    for (const [w, h] of VIEWPORTS) {
      const stage = createStage(w, h);
      assert.ok(solveFor(stage, 0.5, 0.28, 3.3, 1, 1.3, 0, 0, 0, anchor));
      solveFlatPlane(anchor);
      const limit = marbleRadiusPx(stage, 1.3) / 4;
      const bottom = axisOffsetPx(stage, anchor, 1, 0.5, 0.28, 3.3, 1, 1.3);
      assert.ok(bottom > limit, `${w}x${h}: old bottom offset ${bottom.toFixed(2)}px should exceed ${limit.toFixed(2)}px`);
    }
    // 가장자리 가까이에서는 예전 계산이 훨씬 더 어긋났어요.
    const stage = createStage(1600, 950);
    assert.ok(solveFor(stage, 0.88, 0.2, 3.3, 1, 1.3, 0, 0, 0, anchor));
    solveFlatPlane(anchor);
    assert.ok(axisOffsetPx(stage, anchor, 1, 0.88, 0.2, 3.3, 1, 1.3) > marbleRadiusPx(stage, 1.3) * 4);
  });

  it('the first ring and the wake are injected at the marble screen position', () => {
    // 물결(FBO·해석 고리·자국)은 화면 UV에 그려지고, 천 셰이더는 진짜 화면 UV로 읽어요.
    assert.match(sceneSource, /vClipXyw = clipPos\.xyw;/);
    assert.match(
      sceneSource,
      /vec2 suv = clamp\(\(vClipXyw\.xy \/ max\(0\.0001, vClipXyw\.z\)\) \* 0\.5 \+ 0\.5, 0\.002, 0\.998\);/
    );
    assert.doesNotMatch(sceneSource, /vScreenUv/);
    // 첫 잔물결은 구슬 자리를 따라가요. 옛 쉬는 자리(v = 0.36)에 고정하면 안 돼요.
    assert.match(
      sceneSource,
      /if \(pendingBurstU < 0\) \{\s*pendingBurstU = marbleU;\s*pendingBurstV = marbleV;/
    );
    assert.match(sceneSource, /let pendingBurstU = -1;/);
    // 다시 시작하는 것은 한 번뿐이고, 누른 자리의 물결은 옮기지 않아요.
    assert.equal(sceneSource.match(/pendingBurstU = -1;/g)?.length, 2);
    assert.match(sceneSource, /pendingBurstU = -1;[\s\S]{0,120}welcomeRestartLeft = false;/);
    assert.match(sceneSource, /pendingBurstStrength <= 0\.001 &&[\s\S]{0,160}welcomeBurstElapsed >= 0/);
    // 구르는 물결과 자국도 같은 구슬 UV를 써요.
    assert.match(sceneSource, /queuedMarbleWaveU = marbleU;\s*queuedMarbleWaveV = marbleV;/);
    assert.match(sceneSource, /shiftAndPushTrailNode\(marbleU, marbleV, wakeStrength\);/);
    assert.match(sceneSource, /const worldToUvU = \(wx: number\): number => marbleWorldToUvU\(wx, currentAspect\);/);

    for (const [w, h] of VIEWPORTS) {
      const aspect = w / h;
      const r = marbleRadiusForAspect(aspect);
      // 쉬는 자리 여러 곳: 예전 자리(-0.28)와 글 아래로 내려간 자리.
      for (const restY of [-0.28, -0.44, -0.406, -0.6]) {
        const u = marbleWorldToUvU(0, aspect);
        const v = marbleWorldToUvV(restY);
        const ringPx = [u * w, (1 - v) * h];
        const marblePx = [w / 2, ((1 - restY) / 2) * h];
        const off = Math.hypot(ringPx[0] - marblePx[0], ringPx[1] - marblePx[1]);
        const limit = (marbleDrawnWorldRadius(r, 1.3) * h) / 8;
        assert.ok(off <= limit, `${w}x${h} rest ${restY}: ring ${off.toFixed(2)}px from the marble`);
        // 예전처럼 v = 0.36에 고정하면 내려간 구슬과 어긋나요.
        if (restY < -0.3) {
          const oldOff = Math.abs((1 - 0.36) * h - marblePx[1]);
          assert.ok(oldOff > limit, `${w}x${h} rest ${restY}: the fixed old centre must miss`);
        }
      }
    }
  });

  it('reports the ripples the cloth really draws, so another picture can answer them', () => {
    const call = sceneSource.indexOf('if (onWave && needsMarblePass) {');
    // 첫 파동의 자리를 구슬에 맞춘 뒤, 물결을 다 쓰기 전에 알려요.
    assert.ok(call > sceneSource.indexOf('if (pendingBurstU < 0) {'));
    assert.ok(call < sceneSource.indexOf('PASS 1: Step 2D Wave Equation FBO'));
    assert.match(sceneSource, /onWave\(pendingBurstU, pendingBurstV, Math\.min\(1, pendingBurstStrength\)\);/);
    assert.match(sceneSource, /elapsed - lastRollWaveElapsed >= 0\.26/);
  });

  it('keeps wake nodes on the marble path when the aspect changes', () => {
    for (const worldX of [-1.2, -0.3, 0, 0.45, 1.1]) {
      for (const [a0, a1] of [
        [1600 / 950, 390 / 844],
        [390 / 844, 1280 / 800],
        [360 / 740, 360 / 640],
      ] as const) {
        if (Math.abs(worldX) > Math.min(a0, a1) * 0.95) continue;
        const before = marbleWorldToUvU(worldX, a0);
        const after = remapUvUForAspect(before, a0, a1);
        assert.ok(Math.abs(after - marbleWorldToUvU(worldX, a1)) < 1e-9);
      }
    }
  });

  it('the helper numbers match the cloth vertex shader text', () => {
    for (const snippet of [
      'vec2 d1 = normalize(vec2(0.82, 0.57));',
      'vec2 d2 = normalize(vec2(-0.48, 0.88));',
      'vec2 d3 = normalize(vec2(0.94, -0.34));',
      'vec2 d4 = normalize(vec2(0.35, 0.94));',
      'float curve = sin(p.y * 0.34 - t * 0.24) * 0.95 + cos(p.x * 0.28 + t * 0.19) * 0.55;',
      'float ph1 = dot(p, d1) * 0.78 + curve * 0.85 + t * 0.42;',
      'float ph2 = dot(p, d2) * 1.05 - curve * 0.55 - t * 0.34 + 1.2;',
      'float ph3 = dot(p, d3) * 1.48 + curve * 0.40 + t * 0.50 + 2.4;',
      'float ph4 = dot(p, d4) * 2.05 - t * 0.38 + 0.7;',
      'float a1 = 0.62 * energy;',
      'float a2 = 0.36 * energy;',
      'float a3 = 0.18 * energy;',
      'float a4 = 0.09 * energy;',
      'd1 * (cos(ph1) * a1 * 0.46) +',
      'd2 * (cos(ph2) * a2 * 0.42) +',
      'd3 * (cos(ph3) * a3 * 0.36) +',
      'd4 * (cos(ph4) * a4 * 0.28);',
      '1.0 - clamp(coreWell * 0.68 + midWell * 0.40 + wideSag * 0.16, 0.0, 0.82) * min(1.25, press);',
      'xyShift *= mix(1.0, ambientFlatten, 0.74);',
      'xyShift += uMarbleClothShift * (0.74 * (1.0 - ambientFlatten));',
      'zHeight *= ambientFlatten;',
      'float shoulderT = (r - R * 4.55) / (R * 1.85);',
      'float outerShoulder = exp(-(shoulderT * shoulderT)) * 0.085 * clampedPress;',
      'float clampedPress = min(1.55, press);',
      'float wellDepth = (coreWell * 1.72 + midWell * 1.04 + wideSag * 0.68) * press;',
      'xyShift += uMarbleSinkShear * wellDepth;',
      'zHeight += -wellDepth + outerShoulder + radialPleats + motionWave;',
      'float energy = mix(1.0, 0.74, uAuthBlend);',
      'float t = uTime * 0.85;',
      'if (uMarbleSink > 0.005) {',
    ]) {
      assert.ok(sceneSource.includes(snippet), `shader no longer contains: ${snippet}`);
    }
    assert.equal(MARBLE_WELL_DEPTH_PER_SINK, 1.72 + 1.04 + 0.68);
    // 장면이 푼 값을 그대로 셰이더에 넘겨요.
    assert.match(sceneSource, /uMarbleClothPos\.value as THREE\.Vector2\)\.set\(clothAnchor\.x, clothAnchor\.y\)/);
    assert.match(sceneSource, /uMarbleSinkShear\.value as THREE\.Vector2\)\.set\(\s*clothAnchor\.shearX,\s*clothAnchor\.shearY\s*\)/);
    assert.match(sceneSource, /uMarbleClothShift\.value as THREE\.Vector2\)\.set\(\s*clothAnchor\.shiftX,\s*clothAnchor\.shiftY\s*\)/);
    // 높이만 구하는 함수와 전체 함수가 같은 천을 말해요.
    const amb = { sx: 0, sy: 0, z: 0 };
    for (const [x, y, t] of [
      [0, 0, 0],
      [1.3, -2.2, 4.4],
      [-6.1, 3.7, 19.2],
    ] as const) {
      evalSilkAmbient(x, y, t, 0.9, amb);
      assert.ok(Math.abs(amb.z - evalAmbientSilkZ(x, y, t, 0.9)) < 2e-3);
    }
  });
});

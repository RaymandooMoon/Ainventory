import * as THREE from 'three';

/**
 * 실크 천 위에서 구슬이 누르는 자리를 구하는 순수 계산이에요.
 * 장면(loginThreeScenes.ts)과 단위 테스트가 같은 함수를 써요.
 * 숫자는 SILK_CLOTH_VERT 셰이더의 evalSilkDisplace와 같아야 해요 (테스트가 셰이더 글자를 확인해요).
 */

/** 천 메시의 자리와 기울기예요. */
export const CLOTH_MESH_POSE = { z: -0.6, rotX: -0.14, rotY: 0.06 } as const;

/** 구슬이 가라앉은 깊이 1당 우물 바닥이 내려가는 양이에요 (coreWell 1.72 + midWell 1.04 + wideSag 0.68). */
export const MARBLE_WELL_DEPTH_PER_SINK = 1.72 + 1.04 + 0.68;

export interface SilkAmbientOut {
  /** 접힌 천이 옆으로 밀리는 양 (x) */
  sx: number;
  /** 접힌 천이 옆으로 밀리는 양 (y) */
  sy: number;
  /** 접힌 천의 높이 */
  z: number;
}

export interface MarbleClothAnchorOut {
  /** uMarbleClothPos: 우물 중심이 되는 천의 원래 좌표 */
  x: number;
  y: number;
  /** uMarbleSinkShear: 깊이 1당 우물이 옆으로 가는 양 (시선 방향) */
  shearX: number;
  shearY: number;
  /** uMarbleClothShift: 우물 중심에서 접힌 천이 옆으로 밀린 양. 우물 안의 천은 이만큼 함께 밀려요. */
  shiftX: number;
  shiftY: number;
}

export function applyClothMeshPose(mesh: THREE.Object3D): void {
  mesh.position.set(0, 0, CLOTH_MESH_POSE.z);
  mesh.rotation.set(CLOTH_MESH_POSE.rotX, CLOTH_MESH_POSE.rotY, 0);
}

/** 화면 비율이 바뀔 때 천 카메라의 화각을 맞춰요. */
export function applyClothCameraAspect(cam: THREE.PerspectiveCamera, aspect: number): void {
  cam.aspect = aspect;
  cam.fov = aspect < 0.82 ? 48 : 41;
  cam.updateProjectionMatrix();
}

/** 매 프레임 천 카메라의 자리를 맞춰요. */
export function applyClothCameraPose(
  cam: THREE.PerspectiveCamera,
  authBlend: number,
  ptrX: number,
  ptrY: number
): void {
  cam.position.x = ptrX * 0.14;
  cam.position.y = ptrY * 0.10;
  cam.position.z = (cam.aspect < 0.82 ? 8.2 : 7.3) + authBlend * 0.5;
  cam.lookAt(0, 0, -0.4);
  cam.updateMatrixWorld();
}

/** 구슬의 물리 반지름이에요 (화면 높이의 절반 = 1). */
export function marbleRadiusForAspect(aspect: number): number {
  return aspect < 0.78 ? 0.029 : 0.031;
}

/** 화면에 그려지는 구슬의 반지름이에요. 물리 반지름의 약 두 배이고, 깊이 가라앉을수록 조금 작아져요. */
export function marbleDrawnWorldRadius(marbleR: number, sink: number): number {
  const sinkScale = 1.0 - Math.min(1.85, Math.max(0.0, sink)) * 0.072;
  return marbleR * 2.0 * sinkScale;
}

/**
 * 화면 NDC 한 점을 지나는 시선을 천 좌표계로 옮겨요 (시작점과 방향). 새 객체를 만들지 않아요.
 */
export function ndcRayInClothLocal(
  ndcX: number,
  ndcY: number,
  cam: THREE.Camera,
  invClothMat: THREE.Matrix4,
  originOut: THREE.Vector3,
  dirOut: THREE.Vector3
): void {
  dirOut.set(ndcX, ndcY, 0.5).unproject(cam).applyMatrix4(invClothMat);
  originOut.copy(cam.position).applyMatrix4(invClothMat);
  dirOut.sub(originOut);
}

/** 구슬 월드 좌표(가로는 ±화면비, 세로는 ±1)를 화면 UV로 바꿔요. */
export function marbleWorldToUvU(wx: number, aspect: number): number {
  return Math.min(0.99, Math.max(0.01, 0.5 + wx / (2 * Math.max(0.25, aspect))));
}

export function marbleWorldToUvV(wy: number): number {
  return Math.min(0.99, Math.max(0.01, 0.5 + wy * 0.5));
}

/** 접힌 천의 높이만 구해요 (SILK_CLOTH_VERT의 zHeight). */
export function evalAmbientSilkZ(px: number, py: number, t: number, energy: number): number {
  const curve = Math.sin(py * 0.34 - t * 0.24) * 0.95 + Math.cos(px * 0.28 + t * 0.19) * 0.55;
  const ph1 = (px * 0.8211 + py * 0.5708) * 0.78 + curve * 0.85 + t * 0.42;
  const ph2 = (px * -0.4789 + py * 0.8779) * 1.05 - curve * 0.55 - t * 0.34 + 1.2;
  const ph3 = (px * 0.9403 + py * -0.3402) * 1.48 + curve * 0.40 + t * 0.50 + 2.4;
  const ph4 = (px * 0.3490 + py * 0.9371) * 2.05 - t * 0.38 + 0.7;
  return (
    (Math.sin(ph1) * 0.62 +
      Math.sin(ph2) * 0.36 +
      Math.sin(ph3) * 0.18 +
      Math.sin(ph4) * 0.09) *
    energy
  );
}

// d1..d4 = normalize((0.82, 0.57)), normalize((-0.48, 0.88)), normalize((0.94, -0.34)), normalize((0.35, 0.94))
const D1L = Math.hypot(0.82, 0.57);
const D2L = Math.hypot(-0.48, 0.88);
const D3L = Math.hypot(0.94, -0.34);
const D4L = Math.hypot(0.35, 0.94);
const D1X = 0.82 / D1L;
const D1Y = 0.57 / D1L;
const D2X = -0.48 / D2L;
const D2Y = 0.88 / D2L;
const D3X = 0.94 / D3L;
const D3Y = -0.34 / D3L;
const D4X = 0.35 / D4L;
const D4Y = 0.94 / D4L;

/** 구슬이 없을 때의 접힌 천: 옆으로 밀림(xyShift)과 높이(zHeight)예요. */
export function evalSilkAmbient(
  px: number,
  py: number,
  t: number,
  energy: number,
  out: SilkAmbientOut
): SilkAmbientOut {
  const curve = Math.sin(py * 0.34 - t * 0.24) * 0.95 + Math.cos(px * 0.28 + t * 0.19) * 0.55;
  const ph1 = (px * D1X + py * D1Y) * 0.78 + curve * 0.85 + t * 0.42;
  const ph2 = (px * D2X + py * D2Y) * 1.05 - curve * 0.55 - t * 0.34 + 1.2;
  const ph3 = (px * D3X + py * D3Y) * 1.48 + curve * 0.40 + t * 0.50 + 2.4;
  const ph4 = (px * D4X + py * D4Y) * 2.05 - t * 0.38 + 0.7;
  const a1 = 0.62 * energy;
  const a2 = 0.36 * energy;
  const a3 = 0.18 * energy;
  const a4 = 0.09 * energy;
  const c1 = Math.cos(ph1) * a1 * 0.46;
  const c2 = Math.cos(ph2) * a2 * 0.42;
  const c3 = Math.cos(ph3) * a3 * 0.36;
  const c4 = Math.cos(ph4) * a4 * 0.28;
  out.sx = D1X * c1 + D2X * c2 + D3X * c3 + D4X * c4;
  out.sy = D1Y * c1 + D2Y * c2 + D3Y * c3 + D4Y * c4;
  out.z = Math.sin(ph1) * a1 + Math.sin(ph2) * a2 + Math.sin(ph3) * a3 + Math.sin(ph4) * a4;
  return out;
}

/**
 * 우물 한가운데(md = 0)에서 셰이더가 만드는 천의 자리예요. 우물 깊이는 빼고, 가장자리 높이만 넣어요.
 * 가운데에서는 주름·당김·움직임 물결이 모두 0이에요. 셰이더에 넘긴 값(shift)을 그대로 넣어 계산해요.
 */
export function evalMarbleWellRim(
  cx: number,
  cy: number,
  shiftX: number,
  shiftY: number,
  t: number,
  energy: number,
  press: number,
  out: SilkAmbientOut
): SilkAmbientOut {
  evalSilkAmbient(cx, cy, t, energy, out);
  if (press > 0.005) {
    const clampedPress = Math.min(1.55, press);
    const flatten = 1.0 - 0.82 * Math.min(1.25, press);
    const xyKeep = 1.0 + (flatten - 1.0) * 0.74;
    const shoulderT = -4.55 / 1.85;
    out.sx = out.sx * xyKeep + shiftX * (0.74 * (1.0 - flatten));
    out.sy = out.sy * xyKeep + shiftY * (0.74 * (1.0 - flatten));
    out.z = out.z * flatten + Math.exp(-(shoulderT * shoulderT)) * 0.085 * clampedPress;
  }
  out.sx += cx;
  out.sy += cy;
  return out;
}

const rimScratch: SilkAmbientOut = { sx: 0, sy: 0, z: 0 };

/**
 * 구슬을 보는 시선(천 좌표계의 시작점 o, 방향 d) 위에 우물이 놓이도록 우물 중심·기울기·밀림을 구해요.
 * 예전에는 평평한 천(z = 0)과 만나는 점을 그대로 썼는데, 천이 옆으로 밀리고 우물이 천의 수직 방향으로
 * 내려가서 화면에서는 구슬과 다른 자리에 보였어요.
 * 우물 안의 천은 가운데와 같은 양(shift)만큼 밀려서, 넓은 가장자리도 바닥과 같은 축에 놓여요.
 */
export function solveMarbleClothAnchor(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  t: number,
  energy: number,
  press: number,
  out: MarbleClothAnchorOut
): boolean {
  if (!(Math.abs(dz) > 1e-5)) return false;
  const t0 = -oz / dz;
  if (!(t0 > 0)) return false;
  let cx = ox + dx * t0;
  let cy = oy + dy * t0;
  // 고정점 반복: 가장자리 점(가운데 밀림만큼 밀린 뒤)이 시선 위에 오는 원래 좌표를 찾아요.
  for (let i = 0; i < 10; i += 1) {
    evalSilkAmbient(cx, cy, t, energy, rimScratch);
    evalMarbleWellRim(cx, cy, rimScratch.sx, rimScratch.sy, t, energy, press, rimScratch);
    const tz = (rimScratch.z - oz) / dz;
    cx += ox + dx * tz - rimScratch.sx;
    cy += oy + dy * tz - rimScratch.sy;
  }
  if (!Number.isFinite(cx + cy)) return false;
  evalSilkAmbient(cx, cy, t, energy, rimScratch);
  out.x = cx;
  out.y = cy;
  out.shearX = -dx / dz;
  out.shearY = -dy / dz;
  out.shiftX = rimScratch.sx;
  out.shiftY = rimScratch.sy;
  return true;
}

/**
 * 우물 축 위의 점(천 좌표계)이에요. depth 0 = 가장자리 높이, 1 = 바닥.
 * 셰이더는 깊이 w만큼 (shear * w, -w)를 더해요.
 */
export function evalMarbleWellAxisPoint(
  anchor: MarbleClothAnchorOut,
  depth: number,
  t: number,
  energy: number,
  press: number,
  out: THREE.Vector3
): THREE.Vector3 {
  evalMarbleWellRim(anchor.x, anchor.y, anchor.shiftX, anchor.shiftY, t, energy, press, rimScratch);
  const w = MARBLE_WELL_DEPTH_PER_SINK * press * depth;
  return out.set(rimScratch.sx + anchor.shearX * w, rimScratch.sy + anchor.shearY * w, rimScratch.z - w);
}

/** 화면 비율이 바뀔 때, 구슬이 지나간 자리(u)를 같은 월드 자리에 남겨요. */
export function remapUvUForAspect(u: number, prevAspect: number, nextAspect: number): number {
  return 0.5 + ((u - 0.5) * Math.max(0.25, prevAspect)) / Math.max(0.25, nextAspect);
}

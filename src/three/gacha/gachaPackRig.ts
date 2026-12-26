import * as THREE from 'three';
import { BRAND_LOGO_ASPECT, loadBrandLogoPicture } from '../../utils/brandLogoCanvas.ts';
import {
  createBokehParticlesShaderMaterial,
  createEnergyBurstShaderMaterial,
  createFlashOverlayMaterial,
  createPackFoilShaderMaterial,
  createShockwaveShaderMaterial,
} from './gachaVfxShaders.ts';

export interface PackVfxRig {
  readonly root: THREE.Group;
  readonly packPivot: THREE.Group;
  readonly bodyMesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  readonly bodyMat: THREE.ShaderMaterial;
  readonly topStripPivot: THREE.Group;
  readonly topStripMesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  readonly topStripMat: THREE.ShaderMaterial;
  readonly seamLaserMesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  readonly innerSlitMesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  readonly risingCardMesh: THREE.Mesh<THREE.BoxGeometry, THREE.MeshBasicMaterial>;
  readonly burstMesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  readonly burstMat: THREE.ShaderMaterial;
  readonly shockwave1Mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  readonly shockwave1Mat: THREE.ShaderMaterial;
  readonly shockwave2Mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  readonly shockwave2Mat: THREE.ShaderMaterial;
  readonly bokehPoints: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  readonly bokehMat: THREE.ShaderMaterial;
  readonly flashMesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  readonly flashMat: THREE.ShaderMaterial;
  readonly labelTex: THREE.CanvasTexture | null;
  dispose: () => void;
}

const PACK_WIDTH = 1.44;
const PACK_BODY_HEIGHT = 1.72;
const PACK_TOP_HEIGHT = 0.34;
const PACK_SEAM_Y = 0.64;

function createPackLabelTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 640;
  const ctx = canvas.getContext?.('2d');
  if (!ctx || typeof ctx.strokeRect !== 'function' || typeof ctx.beginPath !== 'function') {
    return null;
  }

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
  ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';

  // Outer haute-couture architectural double hairline frame
  ctx.lineWidth = 2;
  ctx.strokeRect(36, 44, 440, 552);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.32)';
  ctx.lineWidth = 1;
  ctx.strokeRect(48, 56, 416, 528);

  // Corner L-ticks
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.lineWidth = 2.5;
  const drawCorner = (x: number, y: number, dx: number, dy: number) => {
    ctx.beginPath();
    ctx.moveTo(x + dx * 22, y);
    ctx.lineTo(x, y);
    ctx.lineTo(x, y + dy * 22);
    ctx.stroke();
  };
  drawCorner(28, 36, 1, 1);
  drawCorner(484, 36, -1, 1);
  drawCorner(28, 604, 1, -1);
  drawCorner(484, 604, -1, -1);

  // Geometric prism crest at center
  ctx.save();
  ctx.translate(256, 268);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.88)';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(0, -86);
  ctx.lineTo(66, 0);
  ctx.lineTo(0, 86);
  ctx.lineTo(-66, 0);
  ctx.closePath();
  ctx.stroke();

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.48)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(0, -60);
  ctx.lineTo(42, 0);
  ctx.lineTo(0, 60);
  ctx.lineTo(-42, 0);
  ctx.closePath();
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(0, -86);
  ctx.lineTo(0, 86);
  ctx.moveTo(-66, 0);
  ctx.lineTo(66, 0);
  ctx.stroke();
  ctx.restore();

  // Brand typography (fails gracefully on mock canvases without font/fillText)
  if (typeof ctx.fillText === 'function') {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // The name stands here until the logo picture has come.
    ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
    ctx.font = '600 44px "Inter", "Pretendard", system-ui, sans-serif';
    ctx.fillText('iNVTRY', 256, 412);

    ctx.fillStyle = 'rgba(255, 255, 255, 0.62)';
    ctx.font = '500 15px "Inter", system-ui, sans-serif';
    ctx.fillText('ATELIER ARCHIVE · STAGE EDITION', 256, 484);

    ctx.fillStyle = 'rgba(255, 255, 255, 0.48)';
    ctx.font = '600 13px "Inter", system-ui, sans-serif';
    ctx.fillText('SERIES 01  ·  18 ARCHITECTURAL STAGES', 256, 542);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;

  // The foil takes only the shape of the label, so the logo is pressed into it like the rest.
  let closed = false;
  tex.addEventListener('dispose', () => {
    closed = true;
  });
  void loadBrandLogoPicture('dark').then((logo) => {
    if (closed || !logo || typeof ctx.drawImage !== 'function') return;
    const width = 296;
    const height = width / BRAND_LOGO_ASPECT;
    ctx.clearRect(100, 358, 312, 106);
    ctx.drawImage(logo, 256 - width / 2, 412 - height / 2, width, height);
    tex.needsUpdate = true;
  });
  return tex;
}

/**
 * Builds a subtly pillowed metallic foil wrapper mesh so specular light sweeps curve organically.
 */
function createPillowedPackGeometry(
  width: number,
  height: number,
  isTopStrip: boolean
): THREE.BufferGeometry {
  const segX = 18;
  const segY = isTopStrip ? 6 : 22;
  const geo = new THREE.PlaneGeometry(width, height, segX, segY);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i += 1) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const nx = x / (width * 0.5);
    const ny = y / (height * 0.5);
    const archX = Math.max(0, Math.cos(nx * Math.PI * 0.5));
    const archY = isTopStrip
      ? Math.max(0, 1 - Math.max(0, ny) * 0.85)
      : Math.max(0, Math.cos(ny * Math.PI * 0.48));
    const bulge = isTopStrip ? 0.045 : 0.095;
    pos.setZ(i, archX * archY * bulge);
  }
  geo.computeVertexNormals();
  return geo;
}

function buildBokehPointCloud(
  isSoftwareGl: boolean
): {
  points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  mat: THREE.ShaderMaterial;
} {
  const count = isSoftwareGl ? 48 : 180;
  const positions = new Float32Array(count * 3);
  const velocities = new Float32Array(count * 3);
  const scales = new Float32Array(count);
  const phases = new Float32Array(count);
  const kinds = new Float32Array(count);

  for (let i = 0; i < count; i += 1) {
    const theta = (i / count) * Math.PI * 2 + (i % 7) * 0.47;
    const radius = 0.25 + ((i * 29) % 100) / 100 * 2.4;
    const y = (((i * 43) % 100) / 100 - 0.5) * 3.8;
    const z = -1.6 + (((i * 19) % 100) / 100) * 2.8;

    positions[i * 3] = Math.cos(theta) * radius;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = z;

    const burstSpeed = 0.65 + (((i * 37) % 100) / 100) * 2.1;
    velocities[i * 3] = Math.cos(theta) * burstSpeed;
    velocities[i * 3 + 1] = (((i * 53) % 100) / 100 - 0.32) * burstSpeed * 1.4;
    velocities[i * 3 + 2] = ((((i * 17) % 100) / 100) - 0.4) * burstSpeed * 0.9;

    scales[i] = 0.24 + (((i * 61) % 100) / 100) * 0.72;
    phases[i] = (i * 0.6180339887) % 1;
    kinds[i] = i % 3 === 0 ? 0.85 : 0.25;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aVelocity', new THREE.BufferAttribute(velocities, 3));
  geo.setAttribute('aScale', new THREE.BufferAttribute(scales, 1));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  geo.setAttribute('aKind', new THREE.BufferAttribute(kinds, 1));

  const mat = createBokehParticlesShaderMaterial();
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  return { points, mat };
}

export function buildPackVfxRig(scene: THREE.Scene, isSoftwareGl: boolean): PackVfxRig {
  const root = new THREE.Group();
  root.name = 'gacha-pack-vfx-rig';
  scene.add(root);

  const labelTex = createPackLabelTexture();

  // Volumetric radial God-Ray burst backdrop behind the pack
  const burstMat = createEnergyBurstShaderMaterial();
  const burstMesh = new THREE.Mesh(new THREE.PlaneGeometry(8.6, 8.6), burstMat);
  burstMesh.position.set(0, 0.12, -1.35);
  root.add(burstMesh);

  // Dual expanding chromatic shockwave rings
  const shockwave1Mat = createShockwaveShaderMaterial();
  const shockwave1Mesh = new THREE.Mesh(new THREE.PlaneGeometry(6.8, 6.8), shockwave1Mat);
  shockwave1Mesh.position.set(0, 0.12, -0.35);
  root.add(shockwave1Mesh);

  const shockwave2Mat = createShockwaveShaderMaterial();
  const shockwave2Mesh = new THREE.Mesh(new THREE.PlaneGeometry(7.6, 7.6), shockwave2Mat);
  shockwave2Mesh.position.set(0, 0.12, -0.25);
  root.add(shockwave2Mesh);

  // Sculpted 3D metallic booster pack
  const packPivot = new THREE.Group();
  packPivot.position.set(0, -0.05, 0.25);
  root.add(packPivot);

  const bodyMat = createPackFoilShaderMaterial(labelTex, false);
  const bodyGeo = createPillowedPackGeometry(PACK_WIDTH, PACK_BODY_HEIGHT, false);
  const bodyMesh = new THREE.Mesh(bodyGeo, bodyMat);
  bodyMesh.position.set(0, PACK_SEAM_Y - PACK_BODY_HEIGHT * 0.5, 0);
  packPivot.add(bodyMesh);

  const topStripPivot = new THREE.Group();
  topStripPivot.position.set(0, PACK_SEAM_Y, 0);
  packPivot.add(topStripPivot);

  const topStripMat = createPackFoilShaderMaterial(null, true);
  const topStripGeo = createPillowedPackGeometry(PACK_WIDTH, PACK_TOP_HEIGHT, true);
  const topStripMesh = new THREE.Mesh(topStripGeo, topStripMat);
  topStripMesh.position.set(0, PACK_TOP_HEIGHT * 0.5, 0);
  topStripPivot.add(topStripMesh);

  // Blazing horizontal plasma cut line along the tear seam
  const seamLaserMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(PACK_WIDTH * 1.12, 0.045),
    new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  seamLaserMesh.position.set(0, PACK_SEAM_Y, 0.12);
  packPivot.add(seamLaserMesh);

  // Vertical HDR light beam erupting from inside the opened pack mouth
  const innerSlitMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(PACK_WIDTH * 0.92, 4.4),
    new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  innerSlitMesh.position.set(0, PACK_SEAM_Y + 0.35, -0.04);
  packPivot.add(innerSlitMesh);

  // Gleaming luminous 3D card silhouette rising out of the torn pouch
  const risingCardMesh = new THREE.Mesh(
    new THREE.BoxGeometry(1.02, 1.38, 0.032),
    new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0,
    })
  );
  risingCardMesh.position.set(0, -0.1, -0.02);
  packPivot.add(risingCardMesh);

  // GPU luminous circular bokeh & starlight embers
  const { points: bokehPoints, mat: bokehMat } = buildBokehPointCloud(isSoftwareGl);
  root.add(bokehPoints);

  // Full-viewport additive whiteout climax flash plane
  const flashMat = createFlashOverlayMaterial();
  const flashMesh = new THREE.Mesh(new THREE.PlaneGeometry(14, 14), flashMat);
  flashMesh.position.set(0, 0.15, 2.1);
  flashMesh.renderOrder = 20;
  root.add(flashMesh);

  const dispose = () => {
    bodyGeo.dispose();
    bodyMat.dispose();
    topStripGeo.dispose();
    topStripMat.dispose();
    seamLaserMesh.geometry.dispose();
    seamLaserMesh.material.dispose();
    innerSlitMesh.geometry.dispose();
    innerSlitMesh.material.dispose();
    risingCardMesh.geometry.dispose();
    risingCardMesh.material.dispose();
    burstMesh.geometry.dispose();
    burstMat.dispose();
    shockwave1Mesh.geometry.dispose();
    shockwave1Mat.dispose();
    shockwave2Mesh.geometry.dispose();
    shockwave2Mat.dispose();
    bokehPoints.geometry.dispose();
    bokehMat.dispose();
    flashMesh.geometry.dispose();
    flashMat.dispose();
    labelTex?.dispose();
  };

  return {
    root,
    packPivot,
    bodyMesh,
    bodyMat,
    topStripPivot,
    topStripMesh,
    topStripMat,
    seamLaserMesh,
    innerSlitMesh,
    risingCardMesh,
    burstMesh,
    burstMat,
    shockwave1Mesh,
    shockwave1Mat,
    shockwave2Mesh,
    shockwave2Mat,
    bokehPoints,
    bokehMat,
    flashMesh,
    flashMat,
    labelTex,
    dispose,
  };
}

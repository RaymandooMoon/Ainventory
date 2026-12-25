import assert from 'node:assert/strict';
import { it } from 'node:test';
import * as THREE from 'three';
import * as c from '../../src/three/megascans/megascansCatalog.ts';
import * as l from '../../src/three/megascans/megascansMaterialLoader.ts';
import {
  HIGH_FASHION_SPRING_PRESETS,
  SpringBoneSolver,
  classifySpringBoneGroup,
} from '../../src/three/stages/springBoneSolver.ts';
import { buildSpringRig, makeDataTex, stepRig } from '../helpers/snowAndStage.ts';

it('rejects megascans traversal and guards URLs and texture roles', () => {
  assert.equal(c.classifyMegascansTextureRole('d_NormalDX.png')?.normalConvention, 'directx');
  assert.deepEqual([c.classifyMegascansTextureRole('i_Gloss.jpg')?.isGloss, c.classifyMegascansTextureRole('README.txt')], [true, null]);
  const ok = { tiers: { desktop: { size: 1024, orm: 'showroom-pedestal/desktop/orm.webp' } } };
  const bad = { tiers: { desktop: { size: 1024, albedo: '../a.webp', normal: 'javascript:alert(1)' } } };
  const slots = { 'showroom-pedestal': ok, 'bad-slot': ok, 'specs-floor': bad };
  assert.deepEqual(Object.keys(c.parseMegascansManifest({ version: 1, slots })?.slots ?? {}), ['showroom-pedestal']);
  assert.equal(c.parseMegascansManifest({ version: 99, slots: {} }), null);
  assert.equal(c.parseMegascansManifest(null), null);
  assert.equal(c.resolveMegascansBaseUrl('javascript:alert(1)'), c.DEFAULT_MEGASCANS_BASE_URL);
  assert.equal(c.resolveMegascansBaseUrl('https://cdn.ainvtry.com/megascans/'), 'https://cdn.ainvtry.com/megascans');
  assert.throws(() => c.resolveMegascansAssetUrl('../etc/passwd', '/assets/megascans'));
});

it('copies uv->uv1, applies PBR, skips software GL, and guards admin RBAC', async () => {
  const plane = new THREE.PlaneGeometry(2, 2);
  assert.ok(l.ensureGeometryUv1ForAo(plane) && plane.getAttribute('uv1') === plane.getAttribute('uv'));
  const uv1 = new THREE.BufferAttribute(new Float32Array(8), 2);
  plane.setAttribute('uv1', uv1);
  assert.deepEqual([l.ensureGeometryUv1ForAo(plane), plane.getAttribute('uv1')], [false, uv1]);
  const [orig, msA, msN, msO] = ['o', 'ma', 'mn', 'mo'].map(makeDataTex);
  const mat = new THREE.MeshStandardMaterial({ map: orig });
  const maps = { albedo: msA, normal: msN, orm: msO };
  l.applyMegascansPbrToMaterial(mat, maps, { slotId: 'atelier-fabric', normalStrength: 0.65, normalConvention: 'directx', preserveOriginalAlbedo: true });
  assert.deepEqual([mat.map, mat.aoMap, mat.normalScale.y, msO.colorSpace], [orig, msO, -0.65, THREE.NoColorSpace]);
  l.applyMegascansPbrToMaterial(mat, maps, { slotId: 'showroom-pedestal', preserveOriginalAlbedo: false });
  assert.deepEqual([mat.map, msA.colorSpace], [msA, THREE.SRGBColorSpace]);
  l.resetMegascansManifestCacheForTest(); let calls = 0;
  const sess = l.createMegascansSession({ isSoftwareGl: true, fetchImpl: async () => { calls++; return new Response('{}'); } });
  assert.deepEqual([await sess.loadSlot('showroom-pedestal'), calls], [null, 0]);
  sess.dispose();
  for (const r of [orig, msA, msN, msO, mat, plane]) r.dispose();
  const rbac = [
    [null, false],
    [undefined, false],
    [{ role: 'member', username: 'a' }, false],
    [{ role: 'site_demo', username: 'site_demo', isSampleDemo: true }, false],
    [{ role: 'admin', username: 'admin', isSampleDemo: true }, false],
    [{ role: 'admin', username: 'owner' }, true],
    [{ role: 'member', username: 'admin' }, true],
    [{ role: 'ops', username: 'o', permissions: ['admin:manage_roles'] }, true],
  ] as const;
  for (const [u, want] of rbac) assert.equal(c.canAccessAdminMegascansLab(u), want);

  assert.deepEqual(
    c.buildMegascansSlotConfigPayload({
      assetName: '  Obsidian Marble 2K  ',
      repeat: 2.456,
      normalStrength: 99,
      aoMapIntensity: -0.5,
      flipNormalY: true,
      preserveOriginalAlbedo: false,
    }),
    {
      assetName: 'Obsidian Marble 2K',
      license: 'Fab Standard License',
      repeat: [2.46, 2.46],
      normalStrength: 3,
      aoMapIntensity: 0,
      flipNormalY: true,
      preserveOriginalAlbedo: false,
    }
  );
});

it('keeps spring-bone dt spikes finite, clamps extreme angles, and resets on reducedMotion', () => {
  assert.deepEqual([classifySpringBoneGroup('Jiggle_Hair_01'), classifySpringBoneGroup('Jiggle_Hair_03_Tip')], ['hair', null]);
  const rig = buildSpringRig();
  const solver = SpringBoneSolver.fromObject3D(rig.root);
  solver.update({ dt: 1 / 60 });
  const bones = [rig.hair1, rig.hair2, rig.jacketFL, rig.bustL, rig.coatF];
  const rests = bones.map((b) => b.quaternion.clone());
  rig.turntable.rotation.y = 1.2; rig.root.updateMatrixWorld(true);
  solver.update({ dt: 10, windWorld: new THREE.Vector3(12, 0, -8) });
  assert.ok(rig.hair1.quaternion.angleTo(rests[0]) > 1e-3 && bones.every((b) => b.quaternion.toArray().every(Number.isFinite)));
  solver.update({ dt: 1 / 60, reducedMotion: true });
  assert.ok(bones.every((b, i) => b.quaternion.angleTo(rests[i]) < 1e-6));

  const clampRig = buildSpringRig();
  const clampSolver = SpringBoneSolver.fromObject3D(clampRig.root);
  clampSolver.update({ dt: 1 / 60 });
  const hairRest = clampRig.hair1.quaternion.clone();
  const bustRest = clampRig.bustL.quaternion.clone();
  stepRig(clampRig, clampSolver, 30, () => {}, new THREE.Vector3(60, 0, 40));
  assert.ok(clampRig.hair1.quaternion.angleTo(hairRest) <= HIGH_FASHION_SPRING_PRESETS.hair.maxAngleRad + 1e-3);
  assert.ok(clampRig.bustL.quaternion.angleTo(bustRest) <= HIGH_FASHION_SPRING_PRESETS.bust.maxAngleRad + 1e-3);
  stepRig(clampRig, clampSolver, 20, (i) => {
    clampRig.turntable.position.y = Math.sin(i * 1.1) * 0.25;
  });
  assert.ok(clampRig.bustL.quaternion.angleTo(bustRest) <= HIGH_FASHION_SPRING_PRESETS.bust.maxAngleRad + 1e-3);
});

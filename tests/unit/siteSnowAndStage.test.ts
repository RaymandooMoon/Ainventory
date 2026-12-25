import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { it } from 'node:test';
import * as THREE from 'three';
import * as a2ui from '../../src/a2ui/index.ts';
import * as snow from '../../src/site/snow/snowScene.js';
import * as snowThree from '../../src/site/snow/snowThree.ts';
import * as presets from '../../src/site/hud/siteA2uiDemoPresets.ts';
import * as dir from '../../src/three/ainvtryStageDirector.ts';
import { createArchitectureStage } from '../../src/three/stages/architectureStage.ts';
import { createStudioStage } from '../../src/three/stages/studioStage.ts';
import {
  createDirectorHarness,
  createHeroPhysicsStub,
  hasForbiddenUrlScheme,
  instrumentGL,
  makeEl,
  mountSnowScene,
  raycastCanvasPoint,
  stepDirector,
} from '../helpers/snowAndStage.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

it('checks snow cap limits, tail dip float math, and flake alpha', () => {
  assert.deepEqual(snow.capLimits(6, 12, true), { peak: 4, front: 3, rim: false });
  assert.deepEqual(snow.capLimits(5, 17, true), { peak: 4, front: 4, rim: true });
  assert.ok(snow.tailDip(0) === 0.45 && Math.abs(snow.tailDip(6.5) - 0.725) < 1e-12 && snow.tailDip(13) === 1);
  const b = [{ left: 0, right: 10, top: 0, bottom: 10 }];
  assert.deepEqual([snow.flakeAlpha(5, 5, 1, b), snow.flakeAlpha(17, 5, 2, b), snow.flakeAlpha(5, -12, 2, b)], [0, 0.5, 1]);
});

it('enforces high-five priority, reduced motion, and warmup-only linking', async (t) => {
  const s = mountSnowScene(t); s.ctrl.start(); s.ctrl.showAdult(); s.advance(2.5);
  s.move(300, 0); s.advance(0.8); assert.ok(s.man.headYaw > 0.1);
  s.stage.dispatchEvent(Object.assign(new Event('pointerdown'), { pointerType: 'touch' }));
  s.advance(0.8); assert.ok(s.man.headYaw < -0.1);
  s.button.dispatchEvent(Object.assign(new Event('pointerenter'), { pointerType: 'mouse' }));
  s.advance(0.4); assert.ok(s.man.waveAngle > 0);
  s.button.dispatchEvent(new Event('click')); s.ctrl.expectHit(3); assert.equal(s.man.waveAngle, 0);
  s.ctrl.hitDock(3, 0, 600);
  s.advance(0.8); assert.equal(s.man.waveTimer, 0);
  s.advance(0.2); assert.ok(s.man.waveTimer > 0);
  s.ctrl.setReducedMotion(true); s.advance(1);
  assert.deepEqual([s.man.waveAngle, s.man.headYaw], [0, 0]);
  const w = mountSnowScene(t, { level: 1, dpr: 2, dockCaps: true });
  const { gl, count } = instrumentGL(w.canvas);
  w.ctrl.start(); assert.equal(count(), 0);
  await w.ctrl.prepare3d(snowThree, gl, new AbortController().signal);
  const warmed = count(); assert.ok(warmed > 0);
  w.ctrl.swap(); w.ctrl.setLevel(3); w.ctrl.setTheme('dark'); w.rect.width = 950; w.ctrl.measure(); w.advance(0.5);
  assert.equal(count(), warmed);
  w.ctrl.fallback(); assert.deepEqual(w.ctrl.info(), { triangles: 0, calls: 0 });
  w.ctrl.setLevel(1); w.ctrl.playIntro(); w.advance(1);
  assert.equal(w.ctrl.busy(), false);
});

it('sleeps in footer, wakes on measure alarm, and stays stopped', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = mountSnowScene(t); s.ctrl.start(); s.ctrl.showAdult();
  s.point.mock.mockImplementation(() => null);
  s.ctrl.setManVisible(false); s.ctrl.setShowFlakes(false);
  let now = 1; const f = (n: number) => { for (let i = 0; i < n; i++) s.getFrame()?.((now += 34)); };
  f(90); assert.deepEqual([s.getFrame(), s.man.blink], [undefined, 1]);
  for (let i = 0; i < 16; i++) { s.ctrl.measure(); t.mock.timers.tick(1000); }
  assert.notEqual(s.getFrame(), undefined);
  f(18); assert.ok(s.man.headYaw < -0.1);
  s.ctrl.stop(); t.mock.timers.tick(70000);
  assert.equal(s.getFrame(), undefined);
});

it('ignores input and stops tracking while stopped or hidden', (t) => {
  const s = mountSnowScene(t);
  s.ctrl.start();
  s.ctrl.showAdult();
  s.ctrl.stop();
  s.move(300, 0);
  s.advance(3);
  s.ctrl.start();
  s.doc.hidden = true;
  s.advance(3);
  assert.equal(s.point.mock.callCount(), 0);
  assert.equal(s.man.headYaw, 0);
});

it('frames NaN aspects, runs 0.85s transitions, checks cooldown, and disposes stages', (t) => {
  const [pos, look, widePos, wideLook] = Array.from({ length: 4 }, () => new THREE.Vector3());
  dir.computeResponsiveCameraPreset(dir.STAGE_CAMERA_PRESETS.specs, 16 / 9, widePos, wideLook, false);
  for (const bad of [Number.NaN, 0, -1, 0.2]) {
    dir.computeResponsiveCameraPreset(dir.STAGE_CAMERA_PRESETS.specs, bad, pos, look, false);
    assert.deepEqual([pos.equals(widePos), look.equals(wideLook)], [true, true]);
  }
  const h = createDirectorHarness();
  const start = new THREE.Vector3(-1.2, -1.5, 0);
  const anchor = h.mocks.studio.module.getMarbleAnchor(0, dir.DEFAULT_STAGE_INTERACTION_STATE);
  h.director.transitionTo('studio', 0, start);
  stepDirector(h.director, 9, 0.425 / 9, 0);
  assert.ok(h.director.isTransitionActive() && h.marbleMesh.position.z > start.clone().lerp(anchor, 0.5).z + 0.5);
  stepDirector(h.director, 10, 0.05, 0.45);
  assert.ok(!h.director.isTransitionActive() && h.marbleMesh.position.distanceTo(anchor) < 1e-3);
  h.director.setReducedMotion(true); h.director.returnToHero(0.9); h.director.setReducedMotion(false); h.camera.updateMatrixWorld();
  const btn = makeEl({ left: 650, top: 760, right: 790, bottom: 800, width: 140, height: 40 });
  h.dockColliders.registerButtons({ studio: btn });
  const hit = raycastCanvasPoint(h.camera, 720, 780);
  assert.deepEqual([1000, 1500, 1800].map((ms) => h.dockColliders.detectHit(hit, 0.18, ms, 700)), ['studio', null, 'studio']);
  h.dockColliders.clear();
  assert.equal(h.dockColliders.detectHit(hit, 0.18, 3000, 700), null);
  t.mock.method(performance, 'now', () => 2500);
  h.dockColliders.registerButtons({ specs: btn });
  h.heroPhysics.position.copy(hit); h.director.update(0.016, 0.2);
  assert.equal(h.director.getActiveStage(), 'specs');
  h.director.setViewportSize(390, 844); h.director.setReducedMotion(true);
  h.director.transitionTo('about', 0.4); h.director.disposeInactiveStages('about');
  assert.deepEqual([h.camera.position.x, h.mocks.about.disposed, h.mocks.studio.disposed, h.director.getStage('specs')], [0, false, true, undefined]);
  h.director.returnToHero(0.9); h.director.disposeInactiveStages('hero');
  assert.equal(h.mocks.about.disposed, true);
});

it('guards duplicate or unregistered transitions, clamps glass%, and gates pointer actions mid-transition', () => {
  const h = createDirectorHarness();
  // No-op on transition to current stage
  h.director.transitionTo('hero', 0);
  assert.equal(h.stageChanges.length, 0);

  // Unregistered stage cannot mutate active stage
  const emptyCam = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 100);
  const emptyDirector = new dir.AinvtryStageDirector(
    new THREE.Scene(),
    emptyCam,
    new THREE.Group(),
    createHeroPhysicsStub().port,
    new dir.DomDockColliderSync(
      emptyCam,
      makeEl({ left: 0, top: 0, right: 1000, bottom: 600, width: 1000, height: 600 })
    )
  );
  emptyDirector.transitionTo('studio', 0);
  assert.equal(emptyDirector.getActiveStage(), 'hero');

  // Pointer drag/move/tap ignored on hero
  h.director.handleLeftPointerDrag(0.2, 0.1);
  h.director.handleLeftPointerMove(0.1, 0.2);
  h.director.handleLeftPointerTap(0.1, 0.2);
  assert.deepEqual(
    [h.mocks.studio.dragCalls.length, h.mocks.studio.moveCalls.length, h.mocks.studio.tapCalls.length],
    [0, 0, 0]
  );

  // During transition: drag/tap blocked, hover move still allowed
  h.director.transitionTo('studio', 0);
  assert.equal(h.director.isTransitionActive(), true);
  h.director.handleLeftPointerDrag(0.3, -0.1);
  h.director.handleLeftPointerTap(-0.2, 0.1);
  h.director.handleLeftPointerMove(-0.4, 0.25);
  assert.equal(h.mocks.studio.dragCalls.length, 0);
  assert.equal(h.mocks.studio.tapCalls.length, 0);
  assert.deepEqual(h.mocks.studio.moveCalls, [{ ndcX: -0.4, ndcY: 0.25 }]);

  h.director.setReducedMotion(true);
  h.director.handleLeftPointerDrag(0.25, 0.05);
  h.director.handleLeftPointerTap(-0.3, 0.15);
  assert.deepEqual(h.mocks.studio.dragCalls, [{ dx: 0.25, dy: 0.05 }]);
  assert.deepEqual(h.mocks.studio.tapCalls, [{ ndcX: -0.3, ndcY: 0.15 }]);

  // Glass % strictly clamped to [0, 1]
  h.director.transitionTo('architecture', 0);
  h.director.setGlassPercent(80);
  h.director.setGlassPercent(150);
  h.director.setGlassPercent(-10);
  assert.deepEqual(h.mocks.architecture.glassHistory.slice(-3), [0.8, 1, 0]);
});

it('sizes unfolded studio-champagne-umbrella to compact luxury fashion proportions (width <= 1.25)', () => {
  const studio = createStudioStage();
  const h = createDirectorHarness({ reducedMotion: true, realStages: [studio] });
  h.director.transitionTo('studio', 0); h.director.updateInteraction({ studioPose: 'rain' });
  h.director.update(0.016, 0.5); studio.group.updateMatrixWorld(true);
  const umbrella = studio.group.getObjectByName('studio-champagne-umbrella')!;
  const size = new THREE.Box3().setFromObject(umbrella).getSize(new THREE.Vector3());
  assert.ok(umbrella.visible && umbrella.scale.x >= 0.99 && size.x > 0.8 && size.x <= 1.25 && size.z > 0.8 && size.z <= 1.25);
  h.director.dispose();
});

it('anchors architecture calendar API, privacy shields, and governance frame height', () => {
  const arch = createArchitectureStage();
  const h = createDirectorHarness({ reducedMotion: true, realStages: [arch] });
  const tierY = (i: number) => arch.group.getObjectByName(`architecture-tier-${i}`)!.position.y;
  const pivot = arch.group.getObjectByName('architecture-tower-pivot')!;
  const gov = arch.group.getObjectByName('architecture-tier-6-governance-frame')!;
  const base = dir.DEFAULT_STAGE_INTERACTION_STATE;
  h.director.transitionTo('architecture', 0);
  h.director.updateInteraction({ architectureSubtab: 'maps', googleApiIndex: 5 });
  h.director.update(0.016, 0.5);
  assert.ok(gov.scale.y > 0);
  assert.ok(Math.abs(arch.getMarbleAnchor(0, { ...base, architectureSubtab: 'maps', googleApiIndex: 5 }).y - (tierY(3) + pivot.position.y)) < 1e-6);
  assert.ok(Math.abs(arch.getMarbleAnchor(0, { ...base, architectureSubtab: 'privacy', privacyShieldId: 'vault' }).y - (tierY(4) + pivot.position.y)) < 1e-6);
  h.director.dispose();
});

it('validates A2UI Wave 4 demo presets and authorized garment hydration', () => {
  assert.equal(presets.getSiteArchDemoPreset('unknown_id' as presets.SiteArchDemoPresetId).id, 'rainy_commute');
  for (const garment of presets.SITE_DEMO_GARMENTS) {
    assert.ok(garment.image_url.startsWith('/assets/garments/') && !garment.image_url.includes('..'));
    assert.equal(hasForbiddenUrlScheme(garment.image_url), false);
  }
  for (const lang of ['ko', 'en'] as const) {
    const map = presets.createSiteDemoAuthorizedGarmentMap(lang);
    for (const id of ['rainy_commute', 'store_duplicate', 'remote_mcp'] as const) {
      const msgs = presets.buildSiteArchDemoA2uiMessages(id, lang);
      const st = a2ui.applyA2uiMessages(a2ui.createInitialA2uiStoreState(), msgs);
      const surf = st.surfaces[`site_arch_demo_${id}`];
      assert.deepEqual([msgs.length, a2ui.validateA2uiMessage(msgs[0]).ok, st.errors.length], [1, true, 0]);
      assert.deepEqual(
        [surf.catalogId, surf.metadata?.llmCostKrw, surf.metadata?.surfaceKind],
        [a2ui.ATELIER_CATALOG_ID, 0, 'site_architecture_demo']
      );
      const model = a2ui.hydrateAuthorizedGarmentsInDataModel(surf.dataModel, map);
      assert.equal(hasForbiddenUrlScheme(model), false);
      if (id === 'rainy_commute') {
        const outfit = surf.componentsById.demo_outfit;
        assert.deepEqual([outfit.swapEnabled, outfit.saveAction, outfit.logWearAction], [false, null, null]);
        const g = a2ui.resolveA2uiValue(outfit.garments, model) as Array<{ image_url: string; name?: string; wear_count: number }>;
        assert.ok(g.every((x) => x.image_url.startsWith('/assets/garments/') && (x.name ?? '').length > 0 && x.wear_count > 0));
      } else if (id === 'store_duplicate') {
        const verdict = surf.componentsById.demo_verdict;
        const topSimId = Number(a2ui.resolveA2uiValue(verdict.topSimilarGarmentId, model));
        assert.equal(a2ui.resolveA2uiValue(verdict.estimatedSavingKrw, model), 249000);
        assert.equal(map.has(topSimId), true);
      }
    }
  }
  assert.equal(a2ui.canInvokeAtelierFunction('recordShoppingDecision', 'renderer', false).code, 'USER_ACTIVATION_REQUIRED');
  assert.equal(a2ui.canInvokeAtelierFunction('recordShoppingDecision', 'agent', true).code, 'CALLER_FORBIDDEN');
  assert.equal(a2ui.canInvokeAtelierFunction('recordShoppingDecision', 'renderer', true).ok, true);
  assert.equal(a2ui.canInvokeAtelierFunction('equipOutfitInStudio', 'renderer', true).ok, true);
  assert.equal(a2ui.canInvokeAtelierFunction('openGarmentDetail', 'renderer', true).ok, true);

  const demoTsx = fs.readFileSync(path.join(REPO_ROOT, 'src/site/hud/SiteArchA2uiLiveDemo.tsx'), 'utf8');
  assert.ok(demoTsx.includes('ALLOWED_SITE_DEMO_ACTIONS'));
  assert.ok(demoTsx.includes('return { ok: false };'));
  assert.ok(demoTsx.includes('garmentMap={authorizedGarments}'));
  assert.ok(demoTsx.includes('didMountSyncRef'));
  assert.equal(demoTsx.includes('(#${matched.id})'), false);
  assert.equal(demoTsx.includes('JSON.stringify'), false);
  assert.equal(demoTsx.includes('formattedWireJson'), false);
});

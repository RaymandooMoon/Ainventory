import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as THREE from 'three';
import {
  STAGE_BACKGROUNDS,
  createInitialEconomyState,
  getStageBackgroundById,
  normalizeEconomyState,
} from '../../src/utils/stageBackgroundCatalog.ts';
import {
  buildEconomyCloudPayload,
  mergeRemoteEconomyState,
  shouldPushMergedEconomyToCloud,
} from '../../src/services/economyCloudSync.ts';
import {
  GACHA_TIER_PALETTES,
  RAINBOW_PRISM_HEX_STOPS,
  decideGachaFakeout,
  getPrismTierMeta,
  getRainbowSpectrumColor,
  resolveGachaTierPalette,
} from '../../src/three/gacha/gachaTierPalette.ts';
import {
  BACKGROUND_TO_BIOME_MAP,
  buildGachaBiomeStage,
  resolveGachaBiomeId,
} from '../../src/three/gacha/gachaBiomeStages.ts';
import {
  type GachaCinematicAct,
  GachaCinematicDirector,
  type GachaHapticStyle,
} from '../../src/three/gacha/gachaCinematicDirector.ts';

function createMockDirectorRenderer(): THREE.WebGLRenderer {
  return {
    domElement: { clientWidth: 390, clientHeight: 844 },
    capabilities: { getMaxAnisotropy: () => 1 },
    setSize() {},
    render() {},
    dispose() {},
  } as unknown as THREE.WebGLRenderer;
}

function withMockCanvasDocument<T>(fn: () => T): T {
  const prevDoc = globalThis.document;
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    writable: true,
    value: {
      createElement: () => ({
        width: 256,
        height: 256,
        getContext: () => null,
      }),
    },
  });
  try {
    return fn();
  } finally {
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      writable: true,
      value: prevDoc,
    });
  }
}

describe('Gacha V2 Tier Palette, Fake-out Rules, 18-Stage Biome Mapping, Director Timeline & Cloud Sync', () => {
  it('aligns all 7 tier palettes with inventoryRarityEngine (C gray, B/B+ sapphire/cyan, A/A+ emerald/jade, S gold, S+ 7-color rainbow)', () => {
    assert.equal(resolveGachaTierPalette('C').cssPrimary, '#A1A1AA');
    assert.equal(resolveGachaTierPalette('C').cssSecondary, '#E4E0D8');
    assert.equal(resolveGachaTierPalette('B').cssPrimary, '#60A5FA');
    assert.equal(resolveGachaTierPalette('B+').cssPrimary, '#38BDF8');
    assert.equal(resolveGachaTierPalette('A').cssPrimary, '#4ADE80');
    assert.equal(resolveGachaTierPalette('A+').cssPrimary, '#34D399');
    assert.equal(resolveGachaTierPalette('S').cssPrimary, '#F5D06B');
    assert.equal(resolveGachaTierPalette('S').cssSecondary, '#D8B27A');
    assert.equal(resolveGachaTierPalette('S+').isRainbowPrism, true);
    assert.equal(RAINBOW_PRISM_HEX_STOPS.length, 7);
    assert.equal(Object.keys(GACHA_TIER_PALETTES).length, 7);

    const out = new THREE.Color();
    for (const t of [0, 0.25, 0.5, 0.75, 1.3]) {
      const res = getRainbowSpectrumColor(t, out);
      assert.equal(res, out);
      assert.ok(Number.isFinite(res.r) && Number.isFinite(res.g) && Number.isFinite(res.b));
    }

    assert.equal(getPrismTierMeta('B').cssHex, '#60A5FA');
    assert.equal(getPrismTierMeta('A').cssHex, '#4ADE80');
    assert.equal(getPrismTierMeta('S').cssHex, '#F5D06B');
  });

  it('enforces exact fake-out probabilities (A/A+: 0.35, S/S+: 0.65, C/B/B+: 0) and disables downgrade fake-out on prism draws', () => {
    for (const tier of ['C', 'B', 'B+'] as const) {
      assert.equal(decideGachaFakeout(tier, null, () => 0.01).isFakeout, false);
    }

    assert.equal(decideGachaFakeout('A', null, () => 0.34).isFakeout, true);
    assert.equal(decideGachaFakeout('A', null, () => 0.36).isFakeout, false);
    assert.equal(decideGachaFakeout('A+', null, () => 0.1).disguiseTier, 'C');
    assert.equal(decideGachaFakeout('A+', null, () => 0.25).disguiseTier, 'B');

    const sFake = decideGachaFakeout('S', null, () => 0.64);
    assert.equal(sFake.isFakeout, true);
    assert.equal(sFake.hasThirdStageAwakening, false);
    assert.equal(decideGachaFakeout('S', null, () => 0.66).isFakeout, false);

    const sPlusFake = decideGachaFakeout('S+', null, () => 0.2);
    assert.equal(sPlusFake.isFakeout, true);
    assert.equal(sPlusFake.hasThirdStageAwakening, true);

    assert.equal(decideGachaFakeout('A', 'A', () => 0.01).isFakeout, false);
    assert.equal(decideGachaFakeout('S', 'S', () => 0.01).isFakeout, false);
    assert.equal(decideGachaFakeout('B', 'B', () => 0.01).isFakeout, false);
  });

  it('maps all 18 STAGE_BACKGROUNDS explicitly across the 6 spatial biomes with safe fallback', () => {
    assert.equal(Object.keys(BACKGROUND_TO_BIOME_MAP).length, STAGE_BACKGROUNDS.length);
    const seenBiomes = new Set<string>();
    for (const bg of STAGE_BACKGROUNDS) {
      assert.ok(
        Object.prototype.hasOwnProperty.call(BACKGROUND_TO_BIOME_MAP, bg.id),
        `Missing biome mapping for ${bg.id}`
      );
      seenBiomes.add(resolveGachaBiomeId(bg.id));
    }
    assert.deepEqual(Array.from(seenBiomes).sort(), [
      'concrete_gallery',
      'cyberpunk',
      'open_sky_courtyard',
      'paris_atelier',
      'private_atelier',
      'seoul_flagship',
    ]);
    assert.equal(resolveGachaBiomeId('unknown_stage_id'), 'private_atelier');
  });

  it('builds all 18 biomes without rain streak meshes, dissolves foreground corridor on Act 4, and cover-scales stage plane on wide viewports', () => {
    const glowTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    for (const bg of STAGE_BACKGROUNDS) {
      const handle = buildGachaBiomeStage(bg, { isSoftwareGl: false, glowTex });
      const rainMeshes: THREE.Object3D[] = [];
      handle.group.traverse((obj) => {
        if (
          (obj as THREE.InstancedMesh).isInstancedMesh &&
          (obj as THREE.InstancedMesh).geometry instanceof THREE.BoxGeometry
        ) {
          rainMeshes.push(obj);
        }
      });
      assert.equal(rainMeshes.length, 0, `${bg.id} must not spawn rain streak BoxGeometry InstancedMesh`);

      const corridor = handle.group.getObjectByName('gacha-biome-corridor');
      const stagePlane = handle.group.getObjectByName('gacha-biome-stage-plane');
      assert.ok(corridor, `${bg.id} missing gacha-biome-corridor`);
      assert.ok(stagePlane, `${bg.id} missing gacha-biome-stage-plane`);

      handle.update(0.28, 3.4, 1.0);
      assert.equal(corridor.visible, true, `${bg.id} corridor should animate during early Act 3`);

      handle.update(1.0, 4.5, 1.0);
      assert.equal(corridor.visible, false, `${bg.id} corridor must dissolve cleanly on Act 4`);

      handle.update(1.0, 4.5, 16 / 9);
      assert.ok(
        stagePlane.scale.x > 1.5,
        `${bg.id} stage plane must cover-scale on 16:9 widescreen (got ${stagePlane.scale.x})`
      );

      handle.dispose();
    }
    glowTex.dispose();
  });

  it('executes 4-Act GachaCinematicDirector timeline: chisel haptics, fake-out shatter, S+ awakening, skipToAct4, redraw reuse, reducedMotion, and dispose', () => {
    withMockCanvasDocument(() => {
      const acts: GachaCinematicAct[] = [];
      const haptics: GachaHapticStyle[] = [];
      let ripOpens = 0;
      let tierImpacts = 0;
      let fakeoutShatters = 0;
      let splusAwakens = 0;

      const director = new GachaCinematicDirector({
        renderer: createMockDirectorRenderer(),
        isSoftwareGl: true,
        callbacks: {
          onActChange: (act) => acts.push(act),
          onHaptic: (h) => haptics.push(h),
          onPackRipOpen: () => {
            ripOpens += 1;
          },
          onTierImpact: () => {
            tierImpacts += 1;
          },
          onFakeoutShatter: () => {
            fakeoutShatters += 1;
          },
          onThirdStageAwaken: () => {
            splusAwakens += 1;
          },
        },
      });

      // 1) S+ full sequence with deterministic fake-out (rng=0.1 < 0.65)
      director.startSequence({
        background: getStageBackgroundById('s_cyber_megacity_plaza'),
        usedPrismTier: null,
        reducedMotion: false,
        rng: () => 0.1,
      });

      // Step through entire 4.8s timeline in 0.065s increments
      for (let step = 0; step < 85; step += 1) {
        director.update(0.065);
        director.render();
      }

      assert.deepEqual(acts, ['act1', 'hitstop', 'act2', 'act3', 'act4']);
      assert.equal(haptics.slice(0, 3).join(','), 'light,medium,medium');
      assert.ok(haptics.includes('heavy'), 'Fake-out shatter must emit heavy haptic');
      assert.equal(ripOpens, 1);
      assert.equal(tierImpacts, 1);
      assert.equal(fakeoutShatters, 1);
      assert.equal(splusAwakens, 1);

      // 2) Interactive swipe-to-tear + tap completion jumps cleanly into hitstop
      acts.length = 0;
      director.startSequence({
        background: getStageBackgroundById('a_hannam_flagship'),
        usedPrismTier: 'A',
        reducedMotion: false,
      });
      director.setTearProgress(0.42);
      assert.ok(director.getTearProgress() >= 0.42);
      director.triggerPackOpen();
      for (let step = 0; step < 12; step += 1) {
        director.update(0.05);
      }
      assert.ok(acts.includes('hitstop'), 'Interactive triggerPackOpen must enter hitstop');

      // 3) Redraw reuse swaps biome cleanly and supports immediate skipToAct4()
      acts.length = 0;
      director.startSequence({
        background: getStageBackgroundById('s_grand_paris_atelier'),
        usedPrismTier: 'S',
        reducedMotion: false,
      });
      assert.equal(acts[0], 'act1');
      director.skipToAct4();
      assert.equal(acts[acts.length - 1], 'act4');

      // 4) reducedMotion jumps straight to act4 on startSequence and resize() updates backdrop coverScale immediately
      acts.length = 0;
      director.startSequence({
        background: getStageBackgroundById('c_concrete_gallery'),
        usedPrismTier: null,
        reducedMotion: true,
      });
      assert.deepEqual(acts, ['act4']);

      director.resize(1600, 900);
      const internalScene = (director as unknown as { scene: THREE.Scene }).scene;
      const stagePlane = internalScene.getObjectByName('gacha-biome-stage-plane');
      assert.ok(stagePlane && stagePlane.scale.x > 1.5, 'resize() on paused Act 4 must update widescreen coverScale');
      director.resize(717, 841);
      director.dispose();
    });
  });

  it('serializes and merges local & remote economy states cleanly including legacy empty {} remote counts and up-to-date false-branch', (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-02T03:00:00.000Z') });
    const local = normalizeEconomyState({
      ...createInitialEconomyState(),
      iBalance: 30,
      unlockedIds: ['c_atelier_plaster', 'b_seoul_cafe_terrace'],
      ownedCounts: { c_atelier_plaster: 4, b_seoul_cafe_terrace: 1 },
      guaranteedPrisms: { B: 1, A: 0, S: 0 },
      lastFreeDrawDate: '2026-12-01',
    });

    const payload = buildEconomyCloudPayload(local, false);
    assert.deepEqual(payload.ownedBackgroundIds, ['c_atelier_plaster', 'b_seoul_cafe_terrace']);
    assert.deepEqual(payload.ownedCounts, { c_atelier_plaster: 4, b_seoul_cafe_terrace: 1 });
    assert.deepEqual(payload.guaranteedPrisms, { B: 1, A: 0, S: 0 });
    assert.equal(payload.freeDrawDate, '2026-12-01');
    assert.equal(payload.merge, false);

    // 1) Server-authoritative remote adoption (synced: true) never resurrects stale local balance/prisms
    const remote = {
      iBalance: 80,
      attendanceStreak: 99, // ignored; derived strictly from attendanceDates
      attendanceDates: ['2026-12-01', '2026-12-02'],
      ownedBackgroundIds: ['a_hannam_flagship'],
      ownedCounts: { c_atelier_plaster: 7, a_hannam_flagship: 2 },
      guaranteedPrisms: { B: 0, A: 2, S: 1 },
      freeDrawDate: '2026-12-02',
      version: 4,
      synced: true,
    };

    const merged = mergeRemoteEconomyState(local, remote);
    assert.equal(merged.iBalance, 80);
    assert.equal(merged.attendanceStreak, 2);
    assert.equal(merged.lastAttendanceDate, '2026-12-02');
    assert.equal(merged.version, 4);
    assert.equal(merged.unlockedIds.includes('a_hannam_flagship'), true);
    assert.equal(merged.unlockedIds.includes('b_seoul_cafe_terrace'), false);
    assert.equal(merged.ownedCounts.c_atelier_plaster, 7);
    assert.equal(merged.ownedCounts.a_hannam_flagship, 2);
    assert.deepEqual(merged.guaranteedPrisms, { B: 0, A: 2, S: 1 });
    assert.equal(merged.lastFreeDrawDate, '2026-12-02');
    assert.equal(shouldPushMergedEconomyToCloud(merged, remote), false);

    // 2) Unsynced remote (brand-new account) preserves local state as lossless one-time migration seed
    const unsyncedRemote = {
      iBalance: 0,
      attendanceDates: [],
      ownedBackgroundIds: [],
      ownedCounts: {},
      guaranteedPrisms: { B: 0, A: 0, S: 0 },
      version: 0,
      synced: false,
    };
    const seeded = mergeRemoteEconomyState(local, unsyncedRemote);
    assert.equal(seeded.iBalance, local.iBalance);
    assert.equal(seeded.unlockedIds.includes('b_seoul_cafe_terrace'), true);
    assert.equal(shouldPushMergedEconomyToCloud(seeded, unsyncedRemote), true);

    // 3) Legacy pre-V2 server row where ownedCounts is default '{}' backfills unlocked remote backgrounds to 1
    const legacyMerged = mergeRemoteEconomyState(createInitialEconomyState(), {
      iBalance: 50,
      ownedBackgroundIds: ['c_atelier_plaster', 's_grand_paris_atelier'],
      ownedCounts: {},
      guaranteedPrisms: { B: 0, A: 0, S: 0 },
      synced: true,
    });
    assert.equal(legacyMerged.unlockedIds.includes('s_grand_paris_atelier'), true);
    assert.equal(legacyMerged.ownedCounts.s_grand_paris_atelier, 1);

    // 4) Explicit post-synthesis 0 stack in remote state is preserved accurately
    const zeroLocal = normalizeEconomyState({
      unlockedIds: ['c_atelier_plaster'],
      ownedCounts: { c_atelier_plaster: 0 },
      guaranteedPrisms: { B: 1, A: 0, S: 0 },
    });
    const zeroMerged = mergeRemoteEconomyState(zeroLocal, {
      iBalance: 0,
      ownedBackgroundIds: ['c_atelier_plaster'],
      ownedCounts: { c_atelier_plaster: 0 },
      guaranteedPrisms: { B: 1, A: 0, S: 0 },
      synced: true,
    });
    assert.equal(zeroMerged.ownedCounts.c_atelier_plaster, 0);

    // 5) Only past attendance dates older than yesterday KST yield an active streak of 0
    t.mock.timers.setTime(Date.parse('2026-12-04T00:00:00.000Z'));
    const expiredStreakMerged = mergeRemoteEconomyState(local, remote);
    assert.equal(expiredStreakMerged.attendanceStreak, 0);
    assert.equal(expiredStreakMerged.lastAttendanceDate, '2026-12-02');
  });
});

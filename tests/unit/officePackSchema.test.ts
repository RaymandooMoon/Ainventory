// [UPM-OPS-06] White-Label OfficePackManifest v1.0, Dynamic Walkmask & Procedural Soundscape Unit Tests
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createDefaultInvtryOfficePack } from '../../src/office-platform/defaultInvtryPack.ts';
import { validateOfficePackManifest } from '../../src/office-platform/officePackSchema.ts';
import { buildWalkmaskGridFromPolys } from '../../src/dev-hq/exec-slice/officeCanvasOverlays.ts';
import { createOfficeSoundscape } from '../../src/dev-hq/exec-slice/officeSoundscape.ts';

test('[UPM-OPS-06] OfficePackSchema: default Invtry manifest and public JSON packs pass strict validation', () => {
  const pack = createDefaultInvtryOfficePack();
  const res = validateOfficePackManifest(pack);
  assert.equal(res.valid, true, `Expected valid manifest, got errors: ${res.errors.join(', ')}`);
  assert.equal(pack.rooms.length, 2);
  assert.equal(pack.rooms[0].id, 'exec-suite');
  assert.equal(pack.rooms[0].portal.targetRoomId, 'boardroom-suite');
  assert.equal(pack.rooms[1].id, 'boardroom-suite');
  assert.equal(pack.rooms[1].portal.targetRoomId, 'exec-suite');
  assert.equal(pack.agents.length, 4);
  assert.equal(pack.agents[3].id, 'dept-cto-stitch');
  assert.equal(pack.agents[3].nickname, 'Prism');
  assert.equal(pack.agents[3].slotType, 'boardroom-seat');
  assert.equal(pack.agents[3].roomId, 'boardroom-suite');

  const invtryPath = path.resolve(import.meta.dirname, '../../public/office-packs/invtry-exec-pack.json');
  const invtryDisk = JSON.parse(fs.readFileSync(invtryPath, 'utf8'));
  assert.equal(validateOfficePackManifest(invtryDisk).valid, true);
  assert.equal(invtryDisk.rooms.length, 2);
  assert.equal(invtryDisk.agents.length, 4);
  assert.equal(invtryDisk.agents[3].id, 'dept-cto-stitch');

  // Zero-code white-label customer sample pack (`acme-ai-studio`, 4 dynamic agents)
  const acmePath = path.resolve(import.meta.dirname, '../../public/office-packs/acme-ai-studio-pack.json');
  const acmeDisk = JSON.parse(fs.readFileSync(acmePath, 'utf8'));
  const acmeRes = validateOfficePackManifest(acmeDisk);
  assert.equal(acmeRes.valid, true, `Acme pack invalid: ${acmeRes.errors.join(', ')}`);
  assert.equal(acmeDisk.tenant.tenantId, 'acme-ai-studio');
  assert.equal(acmeDisk.tenant.brandName, 'ACME AI');
  assert.equal(acmeDisk.tenant.customWallLogoText, 'ACME AI');
  assert.equal(acmeDisk.tenant.githubRepo, 'acme-ai/finops-core');
  assert.equal(acmeDisk.tenant.probeUrl, 'https://acme-ai.example/');
  assert.deepEqual(
    acmeDisk.agents.map((a: { nickname: string }) => a.nickname),
    ['Nova', 'Audit', 'Pulse', 'Flux']
  );
  assert.deepEqual(
    acmeDisk.agents.map((a: { roleBadge?: string }) => a.roleBadge),
    ['CEO', 'RISK', 'INFRA', 'OPS']
  );
  assert.equal(acmeDisk.agents[3].slotType, 'boardroom-seat');
  assert.equal(acmeDisk.agents[3].roomId, 'boardroom-suite');
});

test('[UPM-OPS-06] OfficePackSchema: rejects invalid version, empty rooms, 0 or >6 agents, or out-of-range UV coordinates', () => {
  const broken = {
    schemaVersion: '2.0',
    packId: '',
    tenant: { tenantId: '', brandName: '' },
    rooms: [],
    agents: [{ id: 'a1', name: 'A', seatUV: { u: 1.5, v: 0.5 }, standUV: { u: 0.2, v: 0.2 }, visitUV: { u: 0.2, v: 0.2 } }],
  };
  const res = validateOfficePackManifest(broken);
  assert.equal(res.valid, false);
  assert.ok(res.errors.length >= 4);

  const base = createDefaultInvtryOfficePack();
  const zeroAgents = { ...base, agents: [] };
  assert.equal(validateOfficePackManifest(zeroAgents).valid, false);

  const sevenAgents = {
    ...base,
    agents: Array.from({ length: 7 }, (_, i) => ({
      ...base.agents[0],
      id: `exec-extra-${i}`,
      deskId: i < 3 ? base.agents[i % 3].deskId : 'none',
    })),
  };
  const sevenRes = validateOfficePackManifest(sevenAgents);
  assert.equal(sevenRes.valid, false);
  assert.ok(sevenRes.errors.some((e) => e.includes('6')));

  const sixAgents = {
    ...base,
    agents: Array.from({ length: 6 }, (_, i) => ({
      ...base.agents[i % 3],
      id: `exec-slot-${i}`,
      deskId: i < 3 ? base.agents[i].deskId : 'none',
      slotType: i < 3 ? ('exec-desk' as const) : ('boardroom-seat' as const),
    })),
  };
  assert.equal(validateOfficePackManifest(sixAgents).valid, true);
});

test('[UPM-OPS-06] Dynamic Walkmask Builder & 0KB Soundscape SSR Guard', () => {
  const pack = createDefaultInvtryOfficePack();
  const grid = buildWalkmaskGridFromPolys(pack.rooms[0].walkablePolys, pack.rooms[0].obstaclePolys);
  assert.ok(grid.cols > 20 && grid.rows > 20);
  const walkableCells = Array.from(grid.cells).filter((c) => c === 1).length;
  assert.ok(walkableCells > 100, `Expected >100 walkable cells, got ${walkableCells}`);

  // Verify desk obstacle centroid is strictly blocked (0)
  const obs0 = pack.rooms[0].obstaclePolys[0];
  const avgU = obs0.reduce((s, p) => s + p.u, 0) / obs0.length;
  const avgV = obs0.reduce((s, p) => s + p.v, 0) / obs0.length;
  const col = Math.floor(avgU * grid.cols);
  const row = Math.floor(avgV * grid.rows);
  assert.equal(grid.cells[row * grid.cols + col], 0, 'Desk obstacle interior must be blocked (0)');

  // Soundscape must be strictly safe in non-browser Node runtime
  const sound = createOfficeSoundscape();
  assert.equal(sound.isEnabled(), false);
  sound.setEnabled(true);
  sound.syncAmbience({ weather: 'rain', curtainsClosed: true });
  sound.playCue('approval');
  sound.playCue('door');
  sound.destroy();
  assert.equal(sound.isEnabled(), false);
});

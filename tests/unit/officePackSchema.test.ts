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
  assert.equal(pack.agents.length, 3);

  const invtryPath = path.resolve(import.meta.dirname, '../../public/office-packs/invtry-exec-pack.json');
  const invtryDisk = JSON.parse(fs.readFileSync(invtryPath, 'utf8'));
  assert.equal(validateOfficePackManifest(invtryDisk).valid, true);
  assert.equal(invtryDisk.rooms.length, 2);

  // Zero-code white-label customer sample pack (`acme-ai-studio`)
  const acmePath = path.resolve(import.meta.dirname, '../../public/office-packs/acme-ai-studio-pack.json');
  const acmeDisk = JSON.parse(fs.readFileSync(acmePath, 'utf8'));
  const acmeRes = validateOfficePackManifest(acmeDisk);
  assert.equal(acmeRes.valid, true, `Acme pack invalid: ${acmeRes.errors.join(', ')}`);
  assert.equal(acmeDisk.tenant.tenantId, 'acme-ai-studio');
  assert.equal(acmeDisk.tenant.brandName, 'ACME AI');
  assert.equal(acmeDisk.tenant.customWallLogoText, 'ACME AI');
  assert.deepEqual(
    acmeDisk.agents.map((a: { nickname: string }) => a.nickname),
    ['Nova', 'Audit', 'Pulse']
  );
});

test('[UPM-OPS-06] OfficePackSchema: rejects invalid version, empty rooms, or out-of-range UV coordinates', () => {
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

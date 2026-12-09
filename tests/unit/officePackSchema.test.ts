import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createDefaultInvtryOfficePack } from '../../src/office-platform/defaultInvtryPack.ts';
import { validateOfficePackManifest } from '../../src/office-platform/officePackSchema.ts';

test('OfficePackSchema: default Invtry manifest and public JSON pack pass strict validation with 2 connected rooms', () => {
  const pack = createDefaultInvtryOfficePack();
  const res = validateOfficePackManifest(pack);
  assert.equal(res.valid, true, `Expected valid manifest, got errors: ${res.errors.join(', ')}`);
  assert.equal(pack.rooms.length, 2);
  assert.equal(pack.rooms[0].id, 'exec-suite');
  assert.equal(pack.rooms[0].portal.targetRoomId, 'boardroom-suite');
  assert.equal(pack.rooms[1].id, 'boardroom-suite');
  assert.equal(pack.rooms[1].portal.targetRoomId, 'exec-suite');
  assert.equal(pack.agents.length, 3);

  const jsonPath = path.resolve(import.meta.dirname, '../../public/office-packs/invtry-exec-pack.json');
  const onDisk = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  const diskRes = validateOfficePackManifest(onDisk);
  assert.equal(diskRes.valid, true, `On-disk pack invalid: ${diskRes.errors.join(', ')}`);
  assert.equal(onDisk.rooms.length, 2);
});

test('OfficePackSchema: rejects invalid version, empty rooms, or out-of-range UV coordinates', () => {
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

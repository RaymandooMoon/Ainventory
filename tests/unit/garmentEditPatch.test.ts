import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildGarmentEditPatch, mergeGarmentDetails } from '../../src/shared/garmentEditPatch.js';

test('compares the draft with the opening form and preserves later edits to omitted fields', () => {
  const opening = {
    brand: 'Original', price: 12000, size: 'M', purchase_store: 'Shop', memo: 'Old',
    garment_details: { rise: 'high', belt_compatible: true, care_profile: { waterTempC: 30, needsLaundryNet: false } },
  };
  const fresh = { ...opening, price: 8000, garment_details: { ...opening.garment_details, rise: 'mid',
    care_profile: { waterTempC: 20, needsLaundryNet: false } } };
  assert.deepEqual(buildGarmentEditPatch(opening, structuredClone(opening)), {});
  const patch = buildGarmentEditPatch(opening, {
    ...opening, brand: '', garment_details: { ...opening.garment_details, belt_compatible: false,
      care_profile: { waterTempC: 30, needsLaundryNet: true } },
  });
  assert.deepEqual(patch, { brand: '', garment_details: { belt_compatible: false, care_profile: { needsLaundryNet: true } } });
  assert.deepEqual(mergeGarmentDetails(fresh.garment_details, patch.garment_details), {
    rise: 'mid', belt_compatible: false, care_profile: { waterTempC: 20, needsLaundryNet: true },
  });
  assert.equal(fresh.garment_details.belt_compatible, true);
});

test('keeps deliberate clears, distinguishes missing locked fields, and removes individual details', () => {
  const opening = { name: 'Coat', price: 7000, size: 'L', garment_details: { rise: 'high', belt_compatible: true } };
  const patch = buildGarmentEditPatch(opening, { price: 0, size: '', garment_details: { belt_compatible: true } });
  assert.deepEqual(patch, { price: 0, size: '', garment_details: { rise: null } });
  assert.deepEqual(mergeGarmentDetails(opening.garment_details, patch.garment_details), { belt_compatible: true });
});

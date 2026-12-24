import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  GARMENT_MATERIAL_OPTIONS,
  normalizeGarmentMaterialKey,
} from '../../src/shared/garmentMetadata.js';

const ROOT = path.resolve(process.cwd());

describe('normalizeGarmentMaterialKey', () => {
  it('normalizes canonical material keys case-insensitively', () => {
    assert.equal(normalizeGarmentMaterialKey('leather'), 'Leather');
    assert.equal(normalizeGarmentMaterialKey('WOOL'), 'Wool');
    assert.equal(normalizeGarmentMaterialKey('  cotton  '), 'Cotton');
    assert.equal(normalizeGarmentMaterialKey('Corduroy'), 'Corduroy');
    assert.equal(normalizeGarmentMaterialKey('18k yellow gold'), '18K Yellow Gold');
    assert.equal(normalizeGarmentMaterialKey('925 sterling silver'), '925 Sterling Silver');
    for (const option of GARMENT_MATERIAL_OPTIONS) {
      assert.equal(normalizeGarmentMaterialKey(option.key.toLowerCase()), option.key);
    }
  });

  it('returns an empty string for unknown or empty materials instead of another option', () => {
    assert.equal(normalizeGarmentMaterialKey('gabardine'), '');
    assert.equal(normalizeGarmentMaterialKey('unknown-fabric'), '');
    assert.equal(normalizeGarmentMaterialKey(''), '');
    assert.equal(normalizeGarmentMaterialKey('   '), '');
    assert.equal(normalizeGarmentMaterialKey(null), '');
    assert.equal(normalizeGarmentMaterialKey(undefined), '');
  });

  it('wires normalized material state and empty option inside ItemDetailSheet', () => {
    const sheetSrc = fs.readFileSync(path.join(ROOT, 'src/components/ItemDetailSheet.jsx'), 'utf8');
    assert.ok(sheetSrc.includes('normalizeGarmentMaterialKey(garment.fabric)'));
    assert.equal(sheetSrc.includes("useState(() => garment.fabric || 'Cotton')"), false);
    const selectIdx = sheetSrc.indexOf('id="detail-material-select"');
    assert.ok(selectIdx > 0);
    const selectBlock = sheetSrc.slice(selectIdx, selectIdx + 420);
    assert.ok(selectBlock.includes('<option value="">{tx(lang, \'선택 안 함\', \'Unspecified\')}</option>'));
  });
});

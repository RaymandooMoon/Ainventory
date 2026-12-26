import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

describe('PickupRequestSheet step 4 contact validation UX', () => {
  it('tracks touched state per field on type and blur and keeps Next disabled until valid', () => {
    const src = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/PickupRequestSheet.tsx'),
      'utf8'
    );

    assert.match(src, /addressLine:\s*false,\s*phone:\s*false,\s*accessNote:\s*false/);
    assert.match(src, /markContactTouched\('addressLine'\)/);
    assert.match(src, /markContactTouched\('phone'\)/);
    assert.match(src, /markContactTouched\('accessNote'\)/);
    assert.match(src, /touchedContact\.addressLine && stepValidation\.errors\.addressLine/);
    assert.match(src, /touchedContact\.phone && stepValidation\.errors\.phone/);
    assert.match(src, /touchedContact\.accessNote && stepValidation\.errors\.accessNote/);
    assert.match(src, /if \(step === 3\) markAllContactTouched\(\);/);
    assert.match(
      src,
      /step < PICKUP_STEPS\.length - 1 \?[\s\S]*?disabled=\{!stepValidation\.valid \|\| submitting\}/
    );
    assert.doesNotMatch(src, /step !== 3 && !stepValidation\.valid/);
  });
});

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { isDefiniteClientRefusal } from '../../src/services/batchUploadRows.ts';
import { COLOR_PALETTE } from '../../src/shared/colorMath.js';
import { GARMENT_COLOR_SWATCHES } from '../../src/shared/garmentMetadata.js';
import {
  detectOfficialLockedPatchViolations,
  isGarmentFieldLocked,
} from '../../src/shared/garmentAcquisition.js';
import { resolveGarmentCareProfile } from '../../src/utils/garmentCareEngine.ts';

const ISOLATED_TEST_DB_PATH = path.join(
  os.tmpdir(),
  `ainventory-keep-entered-${Date.now()}-${Math.random().toString(16).slice(2)}.db`
);
process.env.AINVENTORY_DB_PATH = ISOLATED_TEST_DB_PATH;
process.env.FORCE_SQLJS = '1';

const { sanitizeGarmentDetailsInput } = await import('../../server/garmentMediaHelpers.js');

const ROOT = path.resolve(import.meta.dirname, '../../');
const itemDetailSrc = fs.readFileSync(
  path.join(ROOT, 'src/components/ItemDetailSheet.jsx'),
  'utf8'
);
const addGarmentSrc = fs.readFileSync(
  path.join(ROOT, 'src/components/AddGarmentModal.jsx'),
  'utf8'
);

function extractFunctionBlock(source: string, marker: string): string {
  const start = source.indexOf(marker);
  assert.notEqual(start, -1, `Could not find marker: ${marker}`);
  const braceStart = source.indexOf('{', start + marker.length);
  assert.notEqual(braceStart, -1, `Could not find opening brace for: ${marker}`);
  let depth = 0;
  for (let i = braceStart; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`Unclosed block for: ${marker}`);
}

after(() => {
  for (const suffix of ['', '-wal', '-shm']) {
    const file = `${ISOLATED_TEST_DB_PATH}${suffix}`;
    try {
      if (fs.existsSync(file)) fs.unlinkSync(file);
    } catch {
      // Ignore temp file cleanup failures.
    }
  }
});

describe('Step 1: a garment keeps what the member entered', () => {
  it('(1) ItemDetailSheet keeps the real category and sends category/subcategory only when changed', () => {
    assert.equal(
      itemDetailSrc.includes('normalizeWardrobeCategoryKey'),
      false,
      'ItemDetailSheet must not map real categories through normalizeWardrobeCategoryKey'
    );
    assert.match(itemDetailSrc, /const initialCategory = String\(garment\.category \?\? ''\)\.trim\(\);/);
    assert.match(itemDetailSrc, /key:\s*'dress'/);
    assert.match(itemDetailSrc, /key:\s*'jewelry'/);
    assert.match(itemDetailSrc, /CATEGORIES\.find\(/);
    assert.match(itemDetailSrc, /const \[categoryChanged, setCategoryChanged\] = useState\(false\);/);
    assert.match(itemDetailSrc, /setCategoryChanged\(false\);/);
    assert.match(itemDetailSrc, /setCategoryChanged\(true\);/);

    const handleSave = extractFunctionBlock(itemDetailSrc, 'const handleSave = async (e) =>');
    assert.equal(
      /category:\s*catOpt\.key,/.test(handleSave) && !handleSave.includes('shouldSendCategory'),
      false,
      'handleSave must not unconditionally send category'
    );
    assert.match(handleSave, /const shouldSendCategory =/);
    assert.match(handleSave, /catOpt\.key\.toLowerCase\(\) !== initialCategoryLower/);
    assert.match(handleSave, /\.\.\.\(shouldSendCategory\s*\?\s*\{/);
    assert.match(handleSave, /subcategory:\s*catOpt\.defaultSubcategory/);
  });

  it('(2) Every price input allows any whole won starting at 0 without step={1000}', () => {
    assert.equal(addGarmentSrc.includes('step={1000}'), false);
    assert.equal(itemDetailSrc.includes('step={1000}'), false);

    const addPriceInput = addGarmentSrc.slice(
      addGarmentSrc.indexOf('id="add-garment-price-input"'),
      addGarmentSrc.indexOf('id="add-garment-price-input"') + 320
    );
    assert.match(addPriceInput, /min=\{0\}/);
    assert.match(addPriceInput, /step=\{1\}/);

    const detailPriceInput = itemDetailSrc.slice(
      itemDetailSrc.indexOf('id="detail-price-input"'),
      itemDetailSrc.indexOf('id="detail-price-input"') + 320
    );
    assert.match(detailPriceInput, /min=\{0\}/);
    assert.match(detailPriceInput, /step=\{1\}/);
  });

  it('(3) ItemDetailSheet does not save an inferred care_profile and updates the guess when fabric changes', () => {
    assert.equal(
      itemDetailSrc.includes('useState(() => resolveGarmentCareProfile(garment))'),
      false,
      'careProfile must not be frozen once on mount'
    );
    assert.match(itemDetailSrc, /hasStoredCareValues\(extractStoredCareProfile\(garment\)\)/);
    assert.match(itemDetailSrc, /const careProfile = storedCareProfile\s*\?\s*storedCareProfile\s*:\s*resolveGarmentCareProfile\(\{/);
    assert.match(itemDetailSrc, /fabric:\s*effectiveFabric/);
    assert.match(itemDetailSrc, /const \[careProfileEdited, setCareProfileEdited\] = useState\(false\);/);

    const handleSave = extractFunctionBlock(itemDetailSrc, 'const handleSave = async (e) =>');
    assert.equal(
      /\bcare_profile:\s*careProfile\b/.test(handleSave),
      false,
      'handleSave must not write an unedited inferred care_profile'
    );
    assert.match(handleSave, /careProfileEdited && storedCareProfile && !isCareLocked\s*\? \{ care_profile: storedCareProfile \}\s*: \{\}/);

    const cottonGuess = resolveGarmentCareProfile({ name: '기본 티셔츠', fabric: 'Cotton' });
    const woolGuess = resolveGarmentCareProfile({ name: '기본 티셔츠', fabric: 'Wool' });
    assert.equal(cottonGuess.washMethod, 'machine_normal');
    assert.equal(woolGuess.washMethod, 'wool_delicate');
  });

  it('(4) Save, delete, and submit use a ref lock before the first await and keep one idempotency key until the server answers', () => {
    const addSubmit = extractFunctionBlock(addGarmentSrc, 'const handleSubmit = async (e) =>');
    const addLockIdx = addSubmit.indexOf('if (submittingRef.current) return;');
    const addSetIdx = addSubmit.indexOf('submittingRef.current = true;');
    const addAwaitIdx = addSubmit.indexOf('await ');
    assert.ok(addLockIdx > -1 && addSetIdx > addLockIdx && addSetIdx < addAwaitIdx);
    assert.match(addSubmit, /submittingRef\.current = false;/);
    assert.match(addSubmit, /submitIdempotencyKeyRef\.current \|\| generateClientMutationId\(\)/);
    assert.match(addSubmit, /headers:\s*\{\s*'X-Idempotency-Key':\s*idempotencyKey\s*\}/);
    assert.match(addSubmit, /if \(isDefiniteClientRefusal\(err\)\)\s*\{\s*submitIdempotencyKeyRef\.current = '';\s*\}/);

    const detailSave = extractFunctionBlock(itemDetailSrc, 'const handleSave = async (e) =>');
    const saveLockIdx = detailSave.indexOf('if (savingRef.current || deletingRef.current) return;');
    const saveSetIdx = detailSave.indexOf('savingRef.current = true;');
    const saveAwaitIdx = detailSave.indexOf('await ');
    assert.ok(saveLockIdx > -1 && saveSetIdx > saveLockIdx && saveSetIdx < saveAwaitIdx);
    assert.match(detailSave, /savingRef\.current = false;/);
    assert.match(detailSave, /saveIdempotencyKeyRef\.current \|\| generateClientMutationId\(\)/);
    assert.match(detailSave, /headers:\s*\{\s*'X-Idempotency-Key':\s*idempotencyKey\s*\}/);
    assert.match(detailSave, /if \(isDefiniteClientRefusal\(err\)\)\s*\{\s*saveIdempotencyKeyRef\.current = '';\s*\}/);

    const detailDelete = extractFunctionBlock(itemDetailSrc, 'const handleDelete = async () =>');
    const delLockIdx = detailDelete.indexOf('if (deletingRef.current || savingRef.current) return;');
    const delSetIdx = detailDelete.indexOf('deletingRef.current = true;');
    const delAwaitIdx = detailDelete.indexOf('await ');
    assert.ok(delLockIdx > -1 && delSetIdx > delLockIdx && delSetIdx < delAwaitIdx);
    assert.match(detailDelete, /deletingRef\.current = false;/);
    assert.match(detailDelete, /deleteIdempotencyKeyRef\.current \|\| generateClientMutationId\(\)/);
    assert.match(detailDelete, /headers:\s*\{\s*'X-Idempotency-Key':\s*idempotencyKey\s*\}/);
    assert.match(detailDelete, /if \(isDefiniteClientRefusal\(err\)\)\s*\{\s*deleteIdempotencyKeyRef\.current = '';\s*\}/);

    assert.equal(isDefiniteClientRefusal(new Error('network down')), false);
    assert.equal(isDefiniteClientRefusal({ status: 408 }), false);
    assert.equal(isDefiniteClientRefusal({ status: 500 }), false);
    assert.equal(isDefiniteClientRefusal({ status: 409, data: { code: 'IDEMPOTENCY_IN_PROGRESS' } }), false);
    assert.equal(isDefiniteClientRefusal({ status: 400 }), true);
    assert.equal(isDefiniteClientRefusal({ status: 422 }), true);
  });

  it('(5) Draft load resets every processing cutout/analysis/lookup status so no spinner loops forever', () => {
    assert.equal(
      addGarmentSrc.includes("cutoutStatusFront === 'processing'"),
      false,
      'Must reset processing_local and processing_studio, not only exact "processing"'
    );
    assert.equal(
      addGarmentSrc.includes("cutoutStatusBack === 'processing'"),
      false,
      'Must reset processing_local and processing_studio, not only exact "processing"'
    );
    const normFn = extractFunctionBlock(
      addGarmentSrc,
      'function normalizeRestoredCutoutStatus(rawStatus, hasCutout)'
    );
    assert.match(normFn, /status\.startsWith\('processing'\)/);
    assert.match(normFn, /status === 'processing_studio' && hasCutout \? 'ready_local' : 'idle'/);
    assert.match(
      addGarmentSrc,
      /normalizeRestoredCutoutStatus\(\s*initialDraft\?\.cutoutStatusFront,/
    );
    assert.match(
      addGarmentSrc,
      /normalizeRestoredCutoutStatus\(\s*initialDraft\?\.cutoutStatusBack,/
    );
    assert.match(addGarmentSrc, /initialDraft\.analysisStatus\.startsWith\('processing'\)/);
    assert.match(addGarmentSrc, /initialDraft\.webLookupStatus\.startsWith\('processing'\)/);
  });

  it('(6) Care label photo is shrunk in steps to fit 120000 chars, sent in care_profile.careLabelImageUrl, and warns when dropped', () => {
    const prefix = 'data:image/jpeg;base64,';
    const fitsUrl = `${prefix}${'A'.repeat(120000 - prefix.length)}`;
    const tooLongUrl = `${prefix}${'A'.repeat(120001 - prefix.length)}`;

    const droppedWrongField = sanitizeGarmentDetailsInput({
      care_label_image_url: fitsUrl,
    }) as { care_label_image_url?: unknown; care_profile?: { careLabelImageUrl?: unknown } };
    assert.equal(droppedWrongField.care_label_image_url, undefined);
    assert.equal(droppedWrongField.care_profile, undefined);

    const droppedTooLong = sanitizeGarmentDetailsInput({
      care_profile: { careLabelImageUrl: tooLongUrl },
    }) as { care_profile?: { careLabelImageUrl?: unknown } };
    assert.equal(droppedTooLong.care_profile?.careLabelImageUrl, undefined);

    const keptValid = sanitizeGarmentDetailsInput({
      care_profile: { careLabelImageUrl: fitsUrl },
    }) as { care_profile?: { careLabelImageUrl?: unknown } };
    assert.equal(keptValid.care_profile?.careLabelImageUrl, fitsUrl);

    assert.equal(
      addGarmentSrc.includes('care_label_image_url:'),
      false,
      'AddGarmentModal must not send care_label_image_url outside care_profile'
    );
    assert.match(addGarmentSrc, /const MAX_CARE_LABEL_URL_CHARS = 120000;/);
    const fitFn = extractFunctionBlock(
      addGarmentSrc,
      'async function fitCareLabelImageForServer(rawUrl, compress = prepareUploadPreview)'
    );
    assert.match(fitFn, /for \(const step of CARE_LABEL_COMPRESSION_STEPS\)/);
    assert.match(fitFn, /compress\(trimmed, step\.maxSide, step\.quality\)/);
    assert.match(fitFn, /return '';/);

    const addSubmit = extractFunctionBlock(addGarmentSrc, 'const handleSubmit = async (e) =>');
    assert.match(addSubmit, /await fitCareLabelImageForServer\(careLabelPreview\)/);
    assert.match(addSubmit, /delete rest\.careLabelImageUrl;/);
    assert.match(addSubmit, /return fittedCareLabelUrl \? \{ careLabelImageUrl: fittedCareLabelUrl \} : null;/);
    assert.match(addSubmit, /if \(careLabelDropped\)\s*\{\s*showToast\?\./);
  });

  it('(7) Official colour updates set the matching hex from existing colour tables or clear the old hex', () => {
    const colorFn = extractFunctionBlock(
      addGarmentSrc,
      'function resolveOfficialColorHex(rawColorName)'
    );
    assert.match(colorFn, /GARMENT_COLOR_SWATCHES\.find\(/);
    assert.match(colorFn, /COLOR_PALETTE\.find\(/);
    assert.match(colorFn, /return paletteEntry \? paletteEntry\.hex : '';/);

    const applyFn = extractFunctionBlock(
      addGarmentSrc,
      'const applyOfficialMatchFields = (includePhoto) =>'
    );
    assert.match(
      applyFn,
      /setColorName\(webMatch\.color_name\);\s*setColorHex\(resolveOfficialColorHex\(webMatch\.color_name\)\);/
    );

    const syncFn = extractFunctionBlock(
      addGarmentSrc,
      'const handleConfirmSyncModal = ({ patch, applyOfficialPhoto, appliedCount }) =>'
    );
    assert.match(
      syncFn,
      /setColorName\(patch\.colorName\);\s*setColorHex\(resolveOfficialColorHex\(patch\.colorName\)\);/
    );

    const blackSwatch = GARMENT_COLOR_SWATCHES.find((s) => s.nameEn.toLowerCase() === 'black');
    const creamPalette = COLOR_PALETTE.find((p) => p.name === '크림');
    assert.equal(blackSwatch?.hex, '#1D1D1F');
    assert.equal(creamPalette?.hex, '#DFD5C4');
  });

  it('GE4 (3) locks only stored locked_fields and allows filling an empty size on legacy official rows', () => {
    const partialLockedRow = {
      official_locked: 1,
      locked_fields_json: JSON.stringify(['name', 'brand']),
      name: 'Official Coat',
      brand: 'BRAND',
      size: '95',
      color_name: '블랙',
    };
    assert.equal(isGarmentFieldLocked(partialLockedRow, 'name'), true);
    assert.equal(isGarmentFieldLocked(partialLockedRow, 'size'), false);
    assert.deepEqual(
      detectOfficialLockedPatchViolations(partialLockedRow, { size: '100', color_name: '네이비' }),
      []
    );
    assert.deepEqual(
      detectOfficialLockedPatchViolations(partialLockedRow, { name: 'Changed' }),
      ['name']
    );

    const legacyEmptySizeRow = {
      official_locked: 1,
      locked_fields_json: null,
      name: 'Legacy Coat',
      size: '',
    };
    assert.equal(isGarmentFieldLocked(legacyEmptySizeRow, 'size'), false);
    assert.equal(isGarmentFieldLocked(legacyEmptySizeRow, 'name'), true);
    assert.deepEqual(
      detectOfficialLockedPatchViolations(legacyEmptySizeRow, { size: 'M' }),
      []
    );
    assert.deepEqual(
      detectOfficialLockedPatchViolations({ ...legacyEmptySizeRow, size: 'M' }, { size: 'L' }),
      ['size']
    );

    assert.match(itemDetailSrc, /const isFieldLocked = \(field\) => isGarmentFieldLocked\(garment, field\);/);
    assert.match(itemDetailSrc, /id="detail-size-input"[\s\S]{0,200}disabled=\{isFieldLocked\('size'\)\}/);
    const handleSave = extractFunctionBlock(itemDetailSrc, 'const handleSave = async (e) =>');
    assert.match(handleSave, /\.\.\.\(!isSizeLocked \? \{ size: size\.trim\(\) \} : \{\}\)/);
    assert.match(handleSave, /\.\.\.\(!isNameLocked \? \{ name: resolvedName \} : \{\}\)/);
  });

  it('GE4 (4) shows queued offline save wording and keeps ItemDetailSheet pending state', () => {
    const handleSave = extractFunctionBlock(itemDetailSrc, 'const handleSave = async (e) =>');
    assert.match(handleSave, /if \(isOfflineQueuedGarmentResponse\(res\)\)/);
    assert.match(handleSave, /setSavePending\(true\);/);
    assert.match(handleSave, /offlinePending:\s*true/);
    assert.match(handleSave, /연결을 기다리고 있어요\. 인터넷에 연결되면 변경 내용이 저장돼요\./);
    assert.match(itemDetailSrc, /const \[savePending, setSavePending\] = useState\(\(\) => Boolean\(garment\.offlinePending\)\);/);
    assert.match(itemDetailSrc, /data-item-detail-pending="true"/);
  });
});

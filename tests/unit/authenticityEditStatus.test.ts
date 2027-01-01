import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  areCertifiedValuesEqual,
  buildCertifiedSnapshot,
  buildResaleKitGarmentWithUnsavedEdits,
  diffCertifiedFields,
  evaluateAuthenticityEditState,
  formatAuthenticityEditedDateKst,
  formatAuthenticityEditedLabel,
  formatGarmentAuthenticityEditedLabel,
  hasCertifiedFieldDifference,
  isAuthenticityBaselineTrackedStatus,
  normalizeCertifiedBrand,
  normalizeCertifiedImageUrl,
  normalizeCertifiedPrice,
  parseCertifiedSnapshot,
  resolveCertificateEditedLabel,
  withUnsavedCertifiedEditState,
} from '../../src/shared/authenticityEditStatus.js';
import { computeGarmentInventoryGrade } from '../../src/shared/inventoryRarityEngine.js';
import { getAuthenticityAction } from '../../src/components/authenticity/authenticityAction.ts';
import {
  type ResaleGarmentInput,
  generateResaleListingCopy,
  getResaleSpecCardEditedLabel,
  renderResaleSpecCardPng,
} from '../../src/utils/resaleListingKit.ts';

interface DrawnTextCall {
  text: string;
  x: number;
  y: number;
  maxWidth: number | undefined;
  font: string;
  fillStyle: string;
  textAlign: string;
}

interface DrawnRectCall {
  x: number;
  y: number;
  w: number;
  h: number;
  r: number;
}

function createCanvasMock(): {
  textCalls: DrawnTextCall[];
  rectCalls: DrawnRectCall[];
  restore: () => void;
} {
  const prevDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const prevImage = Object.getOwnPropertyDescriptor(globalThis, 'Image');
  const textCalls: DrawnTextCall[] = [];
  const rectCalls: DrawnRectCall[] = [];

  const ctx = {
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    fillRect() {},
    beginPath() {},
    roundRect(x: number, y: number, w: number, h: number, r: number) {
      rectCalls.push({ x, y, w, h, r });
    },
    fill() {},
    stroke() {},
    drawImage() {},
    fillText(text: string, x: number, y: number, maxWidth?: number) {
      textCalls.push({
        text: String(text),
        x,
        y,
        maxWidth,
        font: this.font,
        fillStyle: this.fillStyle,
        textAlign: this.textAlign,
      });
    },
  };

  const fakeCanvas = {
    width: 0,
    height: 0,
    getContext(kind: string) {
      return kind === '2d' ? ctx : null;
    },
    toBlob(cb: (blob: Blob | null) => void) {
      cb(new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }));
    },
  };

  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      createElement(tag: string) {
        if (tag === 'canvas') return fakeCanvas;
        throw new Error(`Unexpected tag: ${tag}`);
      },
    },
  });
  Object.defineProperty(globalThis, 'Image', {
    configurable: true,
    value: undefined,
  });

  return {
    textCalls,
    rectCalls,
    restore() {
      if (prevDocument) {
        Object.defineProperty(globalThis, 'document', prevDocument);
      } else {
        delete (globalThis as { document?: unknown }).document;
      }
      if (prevImage) {
        Object.defineProperty(globalThis, 'Image', prevImage);
      } else {
        delete (globalThis as { Image?: unknown }).Image;
      }
    },
  };
}

const SAMPLE_SHA_A = 'a'.repeat(64);
const SAMPLE_SHA_B = 'b'.repeat(64);

describe('Post-certification edit detection and disclosure helpers', () => {
  it('normalizes brand, price, and signed image URLs consistently', () => {
    assert.equal(normalizeCertifiedBrand('  Hermès  '), 'hermès');
    assert.equal(normalizeCertifiedBrand('ACNE STUDIOS'), 'acne studios');
    assert.equal(normalizeCertifiedBrand(null), '');

    assert.equal(normalizeCertifiedPrice(null), 0);
    assert.equal(normalizeCertifiedPrice(undefined), 0);
    assert.equal(normalizeCertifiedPrice(''), 0);
    assert.equal(normalizeCertifiedPrice('   '), 0);
    assert.equal(normalizeCertifiedPrice(0), 0);
    assert.equal(normalizeCertifiedPrice('1,250,000'), 1250000);
    assert.equal(normalizeCertifiedPrice(1250000), 1250000);

    assert.equal(
      normalizeCertifiedImageUrl('/uploads/item-1.webp?X-Goog-Signature=abc123&expires=999#top'),
      '/uploads/item-1.webp'
    );
    assert.equal(
      normalizeCertifiedImageUrl('  /uploads/CaseSensitive.WEBP?token=1  '),
      '/uploads/CaseSensitive.WEBP'
    );
    const dataUrl = 'data:image/webp;base64,UklGRh4AAABXRUJQ';
    assert.equal(normalizeCertifiedImageUrl(`  ${dataUrl}  `), dataUrl);
  });

  it('builds and parses certified snapshots and detects per-field diffs', () => {
    const snapshot = buildCertifiedSnapshot(
      {
        image_url: '/uploads/coat.webp?sig=1',
        brand: '  COS  ',
        price: '250,000',
      },
      SAMPLE_SHA_A.toUpperCase()
    );
    assert.deepEqual(snapshot, {
      image_url: '/uploads/coat.webp',
      brand: 'cos',
      price: 250000,
      image_sha256: SAMPLE_SHA_A,
    });

    const parsed = parseCertifiedSnapshot(JSON.stringify(snapshot));
    assert.ok(parsed);
    assert.equal(parseCertifiedSnapshot('not-json'), null);
    assert.equal(parseCertifiedSnapshot('{}'), null);
    assert.equal(parseCertifiedSnapshot('[]'), null);
    assert.equal(parseCertifiedSnapshot(null), null);

    // Identical after normalization (query, case, trim, numeric string)
    assert.equal(
      areCertifiedValuesEqual(parsed, {
        image_url: '/uploads/coat.webp?sig=different',
        brand: 'cos',
        price: 250000,
      }),
      true
    );

    // Same SHA-256 hash treats re-uploaded photo URL as equal when hash is supplied
    assert.equal(
      areCertifiedValuesEqual(
        parsed,
        { image_url: '/uploads/coat-copy.webp', brand: 'COS', price: 250000 },
        SAMPLE_SHA_A
      ),
      true
    );
    assert.deepEqual(
      diffCertifiedFields(
        parsed,
        { image_url: '/uploads/coat-other.webp', brand: 'COS', price: 250000 },
        SAMPLE_SHA_B
      ),
      { image: true, brand: false, price: false }
    );
    assert.deepEqual(
      diffCertifiedFields(parsed, {
        image_url: '/uploads/coat.webp',
        brand: 'Arket',
        price: 250000,
      }),
      { image: false, brand: true, price: false }
    );
    assert.deepEqual(
      diffCertifiedFields(parsed, {
        image_url: '/uploads/coat.webp',
        brand: 'COS',
        price: 300000,
      }),
      { image: false, brand: false, price: true }
    );
  });

  it('evaluates edit state strictly without guessing legacy rows', () => {
    const baseline = JSON.stringify(
      buildCertifiedSnapshot({ image_url: '/uploads/a.webp', brand: 'Dior', price: 1000000 })
    );

    // Non-authentic garment never reports edited
    assert.equal(
      evaluateAuthenticityEditState({
        authenticity_status: 'pending',
        authenticity_certified_json: baseline,
        authenticity_edited_at: '2027-01-01T00:00:00.000Z',
        image_url: '/uploads/b.webp',
        brand: 'Dior',
        price: 1000000,
      }).edited,
      false
    );

    // Legacy certified row without baseline never guesses an edit
    const legacy = evaluateAuthenticityEditState({
      authenticity_status: 'authentic',
      authenticity_certified_json: null,
      authenticity_edited_at: '2027-01-01T00:00:00.000Z',
      image_url: '/uploads/b.webp',
      brand: 'Dior',
      price: 1000000,
    });
    assert.equal(legacy.hasBaseline, false);
    assert.equal(legacy.edited, false);
    assert.equal(legacy.editedAt, null);

    // Reverted values clear edited even if timestamp remained
    const reverted = evaluateAuthenticityEditState({
      authenticity_status: 'authentic',
      authenticity_certified_json: baseline,
      authenticity_edited_at: '2027-01-01T00:00:00.000Z',
      image_url: '/uploads/a.webp?token=xyz',
      brand: ' dior ',
      price: '1000000',
    });
    assert.equal(reverted.edited, false);
    assert.equal(reverted.editedAt, null);

    // Mismatched row with missing timestamp reports edited with null date
    const dateless = evaluateAuthenticityEditState({
      authenticity_status: 'authentic',
      authenticity_certified_json: baseline,
      authenticity_edited_at: null,
      image_url: '/uploads/a.webp',
      brand: 'Dior',
      price: 1200000,
    });
    assert.equal(dateless.edited, true);
    assert.equal(dateless.editedAt, null);

    // Empty prices compare equal
    const emptyBaseline = JSON.stringify(
      buildCertifiedSnapshot({ image_url: '/uploads/a.webp', brand: 'Dior', price: null })
    );
    assert.equal(
      evaluateAuthenticityEditState({
        authenticity_status: 'authentic',
        authenticity_certified_json: emptyBaseline,
        authenticity_edited_at: null,
        image_url: '/uploads/a.webp',
        brand: 'Dior',
        price: 0,
      }).edited,
      false
    );
  });

  it('formats KST dates and KO/EN labels with and without dates', () => {
    // 2026-12-31 15:30 UTC is 2027-01-01 00:30 KST
    assert.equal(formatAuthenticityEditedDateKst('2026-12-31T15:30:00.000Z'), '2027.01.01');
    assert.equal(formatAuthenticityEditedDateKst('2026-12-31T14:59:59.000Z'), '2026.12.31');
    assert.equal(formatAuthenticityEditedDateKst('2026-12-31 15:30:00'), '2027.01.01');
    assert.equal(formatAuthenticityEditedDateKst('2027-01-01'), '2027.01.01');
    assert.equal(formatAuthenticityEditedDateKst('invalid-date'), '');
    assert.equal(formatAuthenticityEditedDateKst(null), '');

    assert.equal(
      formatAuthenticityEditedLabel(true, '2026-12-31T15:30:00.000Z', 'ko'),
      '확인 뒤 수정됨 2027.01.01'
    );
    assert.equal(
      formatAuthenticityEditedLabel(true, '2026-12-31T15:30:00.000Z', 'en'),
      'Edited after certification 2027.01.01'
    );
    assert.equal(formatAuthenticityEditedLabel(true, null, 'ko'), '확인 뒤 수정됨');
    assert.equal(formatAuthenticityEditedLabel(true, null, 'en'), 'Edited after certification');
    assert.equal(formatAuthenticityEditedLabel(false, '2027-01-01T00:00:00.000Z', 'ko'), '');

    assert.equal(
      formatGarmentAuthenticityEditedLabel(
        {
          authenticity_status: 'authentic',
          authenticity_edited: true,
          authenticity_edited_at: '2026-12-31T15:30:00.000Z',
        },
        'ko'
      ),
      '확인 뒤 수정됨 2027.01.01'
    );
    assert.equal(
      formatGarmentAuthenticityEditedLabel(
        {
          authenticity_status: 'authentic',
          authenticity_edited: false,
          authenticity_edited_at: '2026-12-31T15:30:00.000Z',
        },
        'ko'
      ),
      ''
    );
  });

  it('appends post-certification edit text in authenticityAction and rarity engine metadata', () => {
    const koAction = getAuthenticityAction('authentic', 'ko', {
      authenticity_edited: true,
      authenticity_edited_at: '2026-12-31T15:30:00.000Z',
    });
    assert.equal(
      koAction?.description,
      '정품 인증 완료 · 디지털 인증서 발급됨 · 확인 뒤 수정됨 2027.01.01'
    );

    const enDateless = getAuthenticityAction('authentic', 'en', {
      authenticity_edited: true,
      authenticity_edited_at: null,
    });
    assert.equal(
      enDateless?.description,
      'Authenticated · Certificate issued · Edited after certification'
    );

    const cleanAction = getAuthenticityAction('authentic', 'ko');
    assert.equal(cleanAction?.description, '정품 인증 완료 · 디지털 인증서 발급됨');

    const editedGrade = computeGarmentInventoryGrade({
      id: 1,
      name: 'Coat',
      brand: 'Hermès',
      category: 'outer',
      price: 5000000,
      authenticity_status: 'authentic',
      authenticity_edited: true,
      authenticity_edited_at: '2026-12-31T15:30:00.000Z',
    });
    assert.equal(editedGrade.isAuthenticated, true);
    assert.equal(editedGrade.isAuthenticityEdited, true);
    assert.equal(editedGrade.authenticityEditedAt, '2026-12-31T15:30:00.000Z');
  });

  it('includes disclosure in resale copy and draws non-overlapping canvas text in KO and EN', async () => {
    const editedGarment: ResaleGarmentInput = {
      id: 99,
      name: '울 코트',
      brand: 'COS',
      category: 'outer',
      subcategory: 'coat',
      color_name: '블랙',
      fabric: 'Wool',
      price: 350000,
      wear_count: 3,
      authenticity_status: 'authentic',
      authenticity_edited: true,
      authenticity_edited_at: '2026-12-31T15:30:00.000Z',
    };
    const datelessGarment: ResaleGarmentInput = {
      ...editedGarment,
      authenticity_edited_at: null,
    };
    const uneditedGarment: ResaleGarmentInput = {
      ...editedGarment,
      authenticity_edited: false,
      authenticity_edited_at: null,
    };

    assert.equal(getResaleSpecCardEditedLabel(editedGarment, 'ko'), '확인 뒤 수정됨 2027.01.01');
    assert.equal(
      getResaleSpecCardEditedLabel(editedGarment, 'en'),
      'Edited after certification 2027.01.01'
    );
    assert.equal(getResaleSpecCardEditedLabel(datelessGarment, 'ko'), '확인 뒤 수정됨');
    assert.equal(getResaleSpecCardEditedLabel(uneditedGarment, 'en'), '');

    // 판매 글에는 인증 표시가 없으므로 수정 문구도 넣지 않는다.
    const koCopy = generateResaleListingCopy(editedGarment, 'danggeun', 'ko');
    assert.ok(koCopy.body.includes('• 정품 여부: (확인한 근거를 직접 적어 주세요)'));
    assert.ok(!koCopy.body.includes('수정됨'));
    const uneditedKoCopy = generateResaleListingCopy(uneditedGarment, 'danggeun', 'ko');
    assert.ok(uneditedKoCopy.body.includes('• 정품 여부: (확인한 근거를 직접 적어 주세요)'));

    const mock = createCanvasMock();
    try {
      // English longest label with date
      const blobEn = await renderResaleSpecCardPng(editedGarment, { lang: 'en' });
      assert.ok(blobEn);
      const headerEn = mock.textCalls.find((c) => c.text === 'iNVTRY SPEC CERTIFIED');
      const wearEn = mock.textCalls.find((c) => c.text.startsWith('WEAR '));
      const noteEn = mock.textCalls.find((c) => c.text === 'Edited after certification 2027.01.01');
      const stageEn = mock.rectCalls.find((r) => r.x === 84 && r.w === 912);
      assert.ok(headerEn && wearEn && noteEn && stageEn);
      assert.equal(noteEn.x, 84);
      assert.equal(noteEn.maxWidth, 912);
      assert.equal(noteEn.fillStyle, '#515154');
      assert.ok(noteEn.y > headerEn.y, 'Edited label must sit below the header baseline');
      assert.ok(noteEn.y < stageEn.y, 'Edited label must sit above the image stage');
      assert.equal(/[\u{1F300}-\u{1FAFF}]/u.test(noteEn.text), false);

      // Korean label with date
      mock.textCalls.length = 0;
      mock.rectCalls.length = 0;
      await renderResaleSpecCardPng(editedGarment, { lang: 'ko' });
      const noteKo = mock.textCalls.find((c) => c.text === '확인 뒤 수정됨 2027.01.01');
      assert.ok(noteKo);
      assert.equal(noteKo.maxWidth, 912);

      // Unedited authentic garment keeps original layout with no edited label
      mock.textCalls.length = 0;
      mock.rectCalls.length = 0;
      await renderResaleSpecCardPng(uneditedGarment, { lang: 'en' });
      const uneditedHeader = mock.textCalls.find((c) => c.text === 'iNVTRY SPEC CERTIFIED');
      const uneditedNote = mock.textCalls.find((c) => c.text.includes('Edited after certification'));
      const uneditedStage = mock.rectCalls.find((r) => r.x === 84 && r.w === 912);
      assert.ok(uneditedHeader && uneditedStage);
      assert.equal(uneditedHeader.y, 108);
      assert.equal(uneditedStage.y, 140);
      assert.equal(uneditedNote, undefined);
    } finally {
      mock.restore();
    }
  });

  it('flags unsaved certified-field edits for resale disclosure without inventing dates', () => {
    const cleanCertified: ResaleGarmentInput = {
      id: 101,
      name: 'Cashmere Coat',
      brand: 'Hermès',
      price: 5800000,
      image_url: '/uploads/coat-front.webp?X-Goog-Signature=1',
      authenticity_status: 'authentic',
      authenticity_edited: false,
      authenticity_edited_at: null,
    };

    // Normalized-equal values stay clean
    assert.equal(
      hasCertifiedFieldDifference(cleanCertified, {
        ...cleanCertified,
        brand: '  hermès  ',
        price: 5800000,
        image_url: '/uploads/coat-front.webp?X-Goog-Signature=2',
      }),
      false
    );
    const untouched = withUnsavedCertifiedEditState(cleanCertified, {
      ...cleanCertified,
      brand: '  HERMÈS ',
      price: 5800000,
    });
    assert.equal(getResaleSpecCardEditedLabel(untouched, 'ko'), '');

    // Unsaved brand / price / image changes flip authenticity_edited true with null date
    for (const candidate of [
      { ...cleanCertified, brand: 'Different Brand' },
      { ...cleanCertified, price: 6100000 },
      { ...cleanCertified, image_url: '/uploads/coat-other.webp' },
    ]) {
      const overlaid = withUnsavedCertifiedEditState(cleanCertified, candidate);
      assert.equal(overlaid.authenticity_edited, true);
      assert.equal(overlaid.authenticity_edited_at, null);
      assert.equal(getResaleSpecCardEditedLabel(overlaid, 'ko'), '확인 뒤 수정됨');
      assert.equal(getResaleSpecCardEditedLabel(overlaid, 'en'), 'Edited after certification');
      const koListingBody = generateResaleListingCopy(overlaid, 'danggeun', 'ko').body;
      assert.ok(koListingBody.includes('• 정품 여부: (확인한 근거를 직접 적어 주세요)'));
      assert.equal(koListingBody.includes('수정됨'), false);
    }

    // Already-edited saved garment preserves its saved edit timestamp
    const alreadyEdited: ResaleGarmentInput = {
      ...cleanCertified,
      authenticity_edited: true,
      authenticity_edited_at: '2026-12-31T15:30:00.000Z',
    };
    const overlaidExisting = withUnsavedCertifiedEditState(alreadyEdited, {
      ...alreadyEdited,
      price: 6200000,
    });
    assert.equal(overlaidExisting.authenticity_edited, true);
    assert.equal(overlaidExisting.authenticity_edited_at, '2026-12-31T15:30:00.000Z');
    assert.equal(getResaleSpecCardEditedLabel(overlaidExisting, 'ko'), '확인 뒤 수정됨 2027.01.01');

    // Non-authentic garments are left untouched
    const unverified: ResaleGarmentInput = {
      ...cleanCertified,
      authenticity_status: 'unverified',
    };
    const overlaidUnverified = withUnsavedCertifiedEditState(unverified, {
      ...unverified,
      brand: 'Other',
    });
    assert.equal(overlaidUnverified.authenticity_edited, false);

    // Tracked status list covers authentic and pre-verdict statuses only
    for (const status of [
      'authentic',
      'pending',
      'submitted',
      'in_review',
      'action_required',
      'additional_photos_needed',
    ]) {
      assert.equal(isAuthenticityBaselineTrackedStatus(status), true);
    }
    for (const status of ['unverified', 'inconclusive', 'counterfeit', 'cancelled', '', null]) {
      assert.equal(isAuthenticityBaselineTrackedStatus(status), false);
    }
  });

  it('keeps untouched fields on latest saved values, ignores localized brand, and OR-merges certificate state while reloading', () => {
    const refreshedSaved: ResaleGarmentInput = {
      id: 202,
      name: 'Double-Face Coat',
      brand: 'Hermès',
      price: 5800000,
      image_url: '/uploads/new-front.webp?token=2',
      authenticity_status: 'authentic',
      authenticity_edited: false,
      authenticity_edited_at: null,
    };

    // Remote save updated name, brand, and price while form still holds stale editBase values
    const untouchedAfterRefresh = buildResaleKitGarmentWithUnsavedEdits(
      refreshedSaved,
      {
        name: 'Old Coat Name',
        brand: 'Old Brand',
        price: 4900000,
        localizedName: '더블 페이스 코트',
        localizedBrand: '에르메스',
      },
      {
        name: 'Old Coat Name',
        brand: 'Old Brand',
        price: 4900000,
      }
    );
    assert.equal(untouchedAfterRefresh.name, '더블 페이스 코트');
    assert.equal(untouchedAfterRefresh.brand, '에르메스');
    assert.equal(untouchedAfterRefresh.price, 5800000);
    assert.equal(untouchedAfterRefresh.authenticity_edited, false);
    assert.equal(getResaleSpecCardEditedLabel(untouchedAfterRefresh, 'ko'), '');

    // Changing only price keeps untouched localized brand clean and marks unsaved price edit
    const priceOnlyEdit = buildResaleKitGarmentWithUnsavedEdits(
      refreshedSaved,
      {
        name: 'Old Coat Name',
        brand: '에르메스',
        price: 6100000,
        localizedName: '더블 페이스 코트',
        localizedBrand: '에르메스',
      },
      {
        name: 'Old Coat Name',
        brand: '에르메스',
        price: 5800000,
      }
    );
    assert.equal(priceOnlyEdit.brand, '에르메스');
    assert.equal(priceOnlyEdit.price, 6100000);
    assert.equal(priceOnlyEdit.authenticity_edited, true);
    assert.equal(priceOnlyEdit.authenticity_edited_at, null);
    assert.equal(getResaleSpecCardEditedLabel(priceOnlyEdit, 'ko'), '확인 뒤 수정됨');

    // Editing brand compares against raw saved value (not localized display name)
    const editedToOtherBrand = buildResaleKitGarmentWithUnsavedEdits(
      refreshedSaved,
      {
        name: 'Old Coat Name',
        brand: 'Gucci',
        price: 5800000,
        localizedName: '더블 페이스 코트',
        localizedBrand: '에르메스',
      },
      {
        name: 'Old Coat Name',
        brand: '에르메스',
        price: 5800000,
      }
    );
    assert.equal(editedToOtherBrand.brand, 'Gucci');
    assert.equal(editedToOtherBrand.authenticity_edited, true);
    assert.equal(editedToOtherBrand.authenticity_edited_at, null);

    const editedToRawMatch = buildResaleKitGarmentWithUnsavedEdits(
      refreshedSaved,
      {
        name: 'Old Coat Name',
        brand: '  hermès  ',
        price: 5800000,
        localizedName: '더블 페이스 코트',
        localizedBrand: '에르메스',
      },
      {
        name: 'Old Coat Name',
        brand: '에르메스',
        price: 5800000,
      }
    );
    assert.equal(editedToRawMatch.authenticity_edited, false);

    // Editing only name keeps untouched fields on latest saved values and stays clean
    const nameOnlyEdit = buildResaleKitGarmentWithUnsavedEdits(
      refreshedSaved,
      {
        name: 'My Updated Name',
        brand: 'Old Brand',
        price: 4900000,
        localizedName: '더블 페이스 코트',
        localizedBrand: '에르메스',
      },
      {
        name: 'Old Coat Name',
        brand: 'Old Brand',
        price: 4900000,
      }
    );
    assert.equal(nameOnlyEdit.name, 'My Updated Name');
    assert.equal(nameOnlyEdit.brand, '에르메스');
    assert.equal(nameOnlyEdit.price, 5800000);
    assert.equal(nameOnlyEdit.authenticity_edited, false);

    // Certificate display OR-merges parent garment and submission while reloading or stale
    const ts = '2026-12-31T15:30:00.000Z';
    assert.equal(
      resolveCertificateEditedLabel(
        { authenticity_status: 'authentic', authenticity_edited: true, authenticity_edited_at: ts },
        { status: 'authentic', garmentEdited: false, garmentEditedAt: null },
        'ko',
        { isReloading: true }
      ),
      '확인 뒤 수정됨 2027.01.01'
    );
    assert.equal(
      resolveCertificateEditedLabel(
        { authenticity_status: 'authentic', authenticity_edited: false, authenticity_edited_at: null },
        { status: 'authentic', garmentEdited: true, garmentEditedAt: ts },
        'ko',
        { isReloading: true }
      ),
      '확인 뒤 수정됨 2027.01.01'
    );
    assert.equal(
      resolveCertificateEditedLabel(
        { authenticity_status: 'authentic', authenticity_edited: true, authenticity_edited_at: ts },
        { status: 'authentic', garmentEdited: false, garmentEditedAt: null },
        'en',
        { isReloading: false }
      ),
      'Edited after certification 2027.01.01'
    );
    assert.equal(
      resolveCertificateEditedLabel(
        { authenticity_status: 'authentic', authenticity_edited: false, authenticity_edited_at: null },
        { status: 'authentic', garmentEdited: false, garmentEditedAt: null },
        'ko',
        { isReloading: false }
      ),
      ''
    );
  });
});

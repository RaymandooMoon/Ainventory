import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, describe, it } from 'node:test';
import {
  buildWardrobeCsvExport,
  formatJsonBackupSuccessMessage,
  renderSeasonalLookbookPngDataUrl,
} from '../../src/services/garmentCareAndExport.ts';

const origDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');

function restoreDocument(): void {
  if (origDocument) {
    Object.defineProperty(globalThis, 'document', origDocument);
  } else {
    Reflect.deleteProperty(globalThis, 'document');
  }
}

function installFakeCanvasDocument(): { texts: string[] } {
  const texts: string[] = [];
  const fakeCtx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 0,
    font: '',
    textAlign: 'left',
    fillRect() {},
    strokeRect() {},
    beginPath() {},
    arc() {},
    fill() {},
    fillText(text: string) {
      texts.push(String(text));
    },
  };
  const fakeCanvas = {
    width: 0,
    height: 0,
    getContext(kind: string) {
      return kind === '2d' ? fakeCtx : null;
    },
    toDataURL() {
      return 'data:image/png;base64,stub';
    },
  };
  Object.defineProperty(globalThis, 'document', {
    value: {
      createElement(tag: string) {
        assert.equal(tag, 'canvas');
        return fakeCanvas;
      },
    },
    configurable: true,
    writable: true,
  });
  return { texts };
}

function parseCsvRow(line: string): string[] {
  return line.split(',');
}

describe('garmentCareAndExport CSV and lookbook', () => {
  afterEach(() => {
    restoreDocument();
  });

  it('leaves CPW cell empty when wears is 0 or missing or price is 0', () => {
    const csv = buildWardrobeCsvExport(
      [
        { name: '코트', category: 'outer', price: 300000, wear_count: 0 },
        { name: '니트', category: 'top', price: 120000 },
        { name: '무료 티', category: 'top', price: 0, wear_count: 5 },
        { name: '슬랙스', category: 'bottom', price: 100000, wear_count: 4 },
      ],
      'ko'
    );
    const lines = csv.replace(/^\uFEFF/, '').split('\r\n');
    assert.equal(lines.length, 5);
    assert.equal(parseCsvRow(lines[1])[8], '');
    assert.equal(parseCsvRow(lines[2])[8], '');
    assert.equal(parseCsvRow(lines[3])[8], '');
    assert.equal(parseCsvRow(lines[4])[8], '25000');
  });

  it('uses English garment names in English CSV and preserves Korean names in Korean CSV', () => {
    const garments = [
      {
        name: '테스트 아우터',
        name_en: 'Test Outer Coat',
        category: 'outer',
        price: 200000,
        wear_count: 2,
      },
      {
        name: '발마칸 캐시미어 롱코트',
        category: 'outer',
        price: 500000,
        wear_count: 0,
      },
    ];
    const enLines = buildWardrobeCsvExport(garments, 'en').replace(/^\uFEFF/, '').split('\r\n');
    assert.equal(parseCsvRow(enLines[1])[0], 'Test Outer Coat');
    assert.equal(parseCsvRow(enLines[2])[0], 'Balmacaan Cashmere Long Coat');
    assert.equal(parseCsvRow(enLines[2])[8], '');

    const koLines = buildWardrobeCsvExport(garments, 'ko').replace(/^\uFEFF/, '').split('\r\n');
    assert.equal(parseCsvRow(koLines[1])[0], '테스트 아우터');
    assert.equal(parseCsvRow(koLines[2])[0], '발마칸 캐시미어 롱코트');
  });

  it('uses English garment names in English lookbook picture and Korean names in Korean mode', () => {
    const garments = [
      {
        name: '테스트 아우터',
        name_en: 'Test Outer Coat',
        category: 'outer',
        wear_count: 8,
      },
      {
        name: '발마칸 캐시미어 롱코트',
        category: 'outer',
        wear_count: 5,
      },
    ];
    const enCanvas = installFakeCanvasDocument();
    const enUrl = renderSeasonalLookbookPngDataUrl({ garments, lang: 'en' });
    assert.equal(enUrl, 'data:image/png;base64,stub');
    assert.ok(enCanvas.texts.includes('Test Outer Coat'));
    assert.ok(enCanvas.texts.some((t) => t.startsWith('Balmacaan Cashmere Long Co')));
    assert.ok(!enCanvas.texts.includes('테스트 아우터'));
    assert.ok(!enCanvas.texts.includes('발마칸 캐시미어 롱코트'));

    const koCanvas = installFakeCanvasDocument();
    renderSeasonalLookbookPngDataUrl({ garments, lang: 'ko' });
    assert.ok(koCanvas.texts.includes('테스트 아우터'));
    assert.ok(koCanvas.texts.includes('발마칸 캐시미어 롱코트'));
  });
});

describe('formatJsonBackupSuccessMessage', () => {
  it('tells sample accounts what is missing instead of saying full', () => {
    const ko = formatJsonBackupSuccessMessage({}, { isSampleAccount: true, lang: 'ko' });
    assert.equal(ko.isPartial, true);
    assert.doesNotMatch(ko.message, /전체/);
    assert.match(ko.message, /코디/);
    assert.match(ko.message, /착용 기록/);
    assert.match(ko.message, /패킹 리스트/);
    assert.match(ko.message, /보관한 옷/);

    const en = formatJsonBackupSuccessMessage({}, { isSampleAccount: true, lang: 'en' });
    assert.equal(en.isPartial, true);
    assert.doesNotMatch(en.message, /\bfull\b|\bwhole\b/i);
    assert.match(en.message, /outfits/i);
    assert.match(en.message, /wear logs/i);
    assert.match(en.message, /packing lists/i);
    assert.match(en.message, /archived items/i);
  });

  it('says full when server backup omits nothing', () => {
    const ko = formatJsonBackupSuccessMessage(
      { summary: { notIncluded: [], unknownOwnerGarmentsNotIncluded: 0 } },
      { isSampleAccount: false, lang: 'ko' }
    );
    assert.equal(ko.isPartial, false);
    assert.match(ko.message, /전체/);

    const en = formatJsonBackupSuccessMessage(
      { summary: {} },
      { isSampleAccount: false, lang: 'en' }
    );
    assert.equal(en.isPartial, false);
    assert.match(en.message, /\bfull\b/i);
  });

  it('says what is missing in one short sentence when notIncluded or unknownOwnerGarmentsNotIncluded is non-empty', () => {
    const koNotInc = formatJsonBackupSuccessMessage(
      { summary: { notIncluded: ['shared_closets', 'pickup_requests'] } },
      { isSampleAccount: false, lang: 'ko' }
    );
    assert.equal(koNotInc.isPartial, true);
    assert.doesNotMatch(koNotInc.message, /전체/);
    assert.match(koNotInc.message, /shared_closets, pickup_requests/);

    const enUnknown = formatJsonBackupSuccessMessage(
      { summary: {}, unknownOwnerGarmentsNotIncluded: 3 },
      { isSampleAccount: false, lang: 'en' }
    );
    assert.equal(enUnknown.isPartial, true);
    assert.doesNotMatch(enUnknown.message, /\bfull\b|\bwhole\b/i);
    assert.match(enUnknown.message, /3 garments with unknown owner/i);

    const koBoth = formatJsonBackupSuccessMessage(
      { summary: { notIncluded: ['photos'], unknownOwnerGarmentsNotIncluded: 2 } },
      { isSampleAccount: false, lang: 'ko' }
    );
    assert.equal(koBoth.isPartial, true);
    assert.doesNotMatch(koBoth.message, /전체/);
    assert.match(koBoth.message, /photos/);
    assert.match(koBoth.message, /주인 미확인 의류 2벌/);

    const enBool = formatJsonBackupSuccessMessage(
      { summary: { unknownOwnerGarmentsNotIncluded: true } },
      { isSampleAccount: false, lang: 'en' }
    );
    assert.equal(enBool.isPartial, true);
    assert.doesNotMatch(enBool.message, /\bfull\b|\bwhole\b/i);
    assert.match(enBool.message, /garments with unknown owner/i);
  });
});

describe('Export wording in the member language', () => {
  it('names what a backup leaves out in words, not in field names', () => {
    const payload = {
      summary: {
        notIncluded: ['sharedClosetOutfits', 'sharedClosetWearLogs', 'sharedClosetPackingLists'],
      },
    };
    const ko = formatJsonBackupSuccessMessage(payload, { isSampleAccount: false, lang: 'ko' });
    const en = formatJsonBackupSuccessMessage(payload, { isSampleAccount: false, lang: 'en' });
    assert.match(ko.message, /공유 옷장의 코디, 공유 옷장의 착용 기록, 공유 옷장의 짐 목록 제외/);
    assert.match(en.message, /outfits of shared closets/);
    assert.doesNotMatch(ko.message + en.message, /sharedCloset/);
  });

  it('writes colour and fabric in English in the English file and leaves typed words alone', () => {
    const garments = [
      { name: 'Coat', color_name: '블랙', fabric: '울' },
      { name: 'Tee', color_name: 'Ecru', fabric: 'Cotton 98%, Elastane 2%' },
    ];
    const en = buildWardrobeCsvExport(garments, 'en');
    assert.doesNotMatch(en, /[가-힣]/);
    assert.match(en, /Ecru,"Cotton 98%, Elastane 2%"/);
    const ko = buildWardrobeCsvExport(garments, 'ko');
    assert.match(ko, /블랙,울/);
  });
});

describe('WardrobeCareArchiveSheet export error and notice contracts', () => {
  it('saves nothing and offers retry on signed-in export failure, and uses partial-backup messaging', () => {
    const src = readFileSync(
      new URL('../../src/components/WardrobeCareArchiveSheet.tsx', import.meta.url),
      'utf8'
    );
    assert.match(src, /formatJsonBackupSuccessMessage/);
    assert.match(src, /if \(res\?\.backup && !res\.offlineQueued && !res\._fromOfflineCache\)/);
    assert.match(src, /setExportError\(msg\);[\s\S]*return;[\s\S]*triggerBrowserDownload/);
    assert.match(src, /role="alert"[\s\S]*data-export-error="true"[\s\S]*data-export-retry-btn="true"/);
    assert.match(src, /data-export-notice="true"/);
    assert.match(src, /unknownOwnerGarmentsNotIncluded/);
  });
});

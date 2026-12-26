import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  CARE_PICKUP_PARTNERS,
  FABRIC_CARE_GUIDES,
  SEASONAL_STORAGE_CHECKLIST,
  buildWardrobeCsvExport,
  buildWardrobeJsonBackup,
  resolveFabricCareGuide,
} from '../../src/services/garmentCareAndExport.ts';
import {
  analyzeWardrobeGaps,
  buildAffiliateSearchLinks,
} from '../../src/services/wardrobeGapEngine.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

describe('Wave 6: Gap Affiliate Explorer, Fabric Care Guide & Wardrobe Archive Backup', () => {
  it('generates Musinsa, 29CM, SSG, and Web affiliate links with UTM tags and matched owned closet items', () => {
    const sampleGarments = [
      { id: 1, name: '화이트 옥스포드 셔츠', category: 'top', color_name: '화이트', color_hex: '#FFFFFF', fabric: '면 100%', wear_count: 14 },
      { id: 2, name: '블랙 울 슬랙스', category: 'bottom', color_name: '블랙', color_hex: '#111111', fabric: '울 100%', wear_count: 20 },
      { id: 3, name: '베이지 치노 팬츠', category: 'bottom', color_name: '베이지', color_hex: '#D4C3A8', fabric: '코튼 트윌', wear_count: 8 },
    ];
    const recs = analyzeWardrobeGaps(sampleGarments, 3);
    assert.ok(recs.length >= 1, 'should return gap recommendations');
    const top = recs[0];
    assert.ok(top.estimatedCpwKrw > 0, 'should compute estimated CPW');
    assert.equal(top.affiliateLinks.length, 4, 'should include 4 shopping discovery links');
    assert.deepEqual(
      top.affiliateLinks.map((l) => l.id),
      ['musinsa', '29cm', 'ssg', 'brand_search']
    );
    for (const link of top.affiliateLinks) {
      assert.match(link.url, /^https:\/\//);
      if (link.id === 'brand_search') {
        assert.match(link.url, /google\.com\/search\?q=/);
      } else {
        assert.match(link.url, /utm_source=ainvtry/);
      }
    }
    assert.ok(top.matchedOwnedItems.length >= 1, 'should pair with owned complementary garments');

    const directLinks = buildAffiliateSearchLinks('네이비 테일러드 블레이저', 'Navy Tailored Blazer');
    assert.equal(directLinks.length, 4);
    assert.ok(directLinks[0].url.includes('musinsa.com'));
  });

  it('resolves all 7 fabric care guides accurately from Korean & English garment text', () => {
    assert.equal(FABRIC_CARE_GUIDES.length, 7);
    assert.equal(SEASONAL_STORAGE_CHECKLIST.length, 3);
    assert.equal(CARE_PICKUP_PARTNERS.length, 3);

    assert.equal(resolveFabricCareGuide('캐시미어 100%', 'top').key, 'cashmere');
    assert.equal(resolveFabricCareGuide('이탈리안 가죽 로퍼', 'shoes').key, 'leather');
    assert.equal(resolveFabricCareGuide('고어텍스 방수 쉘 자켓', 'outer').key, 'waterproof');
    assert.equal(resolveFabricCareGuide('실크 블라우스', 'top').key, 'silk');
    assert.equal(resolveFabricCareGuide('생지 셀비지 데님', 'bottom').key, 'denim');
    assert.equal(resolveFabricCareGuide('메리노 울 코트', 'outer').key, 'wool');
    assert.equal(resolveFabricCareGuide('코튼 옥스포드 셔츠', 'top').key, 'cotton_linen');
  });

  it('produces Excel-safe UTF-8 BOM RFC-4180 CSV export with quote escaping and CPW', () => {
    const csv = buildWardrobeCsvExport(
      [
        {
          name: '코트, "더블" 울',
          category: 'outer',
          subcategory: '코트',
          brand: 'A.P.C.',
          color_name: '네이비',
          fabric: '울 90%',
          price: 400000,
          wear_count: 10,
          last_worn_date: '2026-11-28',
        },
      ],
      'ko'
    );
    assert.ok(csv.startsWith('\uFEFF'), 'must start with UTF-8 BOM for Korean Excel compatibility');
    assert.ok(csv.includes('"코트, ""더블"" 울"'), 'must escape commas and quotes cleanly');
    assert.ok(csv.includes(',400000,10,40000,'), 'must include price, wears, and calculated CPW');
    assert.ok(csv.includes('드라이클리닝'), 'must include resolved care guide tag');
  });

  it('builds secret-free portable JSON backup payload', () => {
    const backup = buildWardrobeJsonBackup({
      user: {
        id: 7,
        displayName: 'Raymond',
        email: 'raymond@ainvtry.com',
        password_hash: 'MUST_NEVER_APPEAR',
        sessionToken: 'SECRET_TOKEN',
      },
      garments: [{ id: 1, name: '울 블레이저' }],
    });
    assert.equal(backup.schema, 'invtry.wardrobe.backup.v1');
    assert.equal(backup.summary.garmentCount, 1);
    const serialized = JSON.stringify(backup);
    assert.equal(serialized.includes('MUST_NEVER_APPEAR'), false);
    assert.equal(serialized.includes('SECRET_TOKEN'), false);
  });

  it('enforces Stitch UI-7 A / UI-8 B opacity sync and Humanizer UI copy hygiene', () => {
    const gapTsx = fs.readFileSync(path.join(ROOT, 'src', 'components', 'GapAffiliateSheet.tsx'), 'utf8');
    const gapCss = fs.readFileSync(path.join(ROOT, 'src', 'components', 'GapAffiliateSheet.css'), 'utf8');
    const careTsx = fs.readFileSync(path.join(ROOT, 'src', 'components', 'WardrobeCareArchiveSheet.tsx'), 'utf8');
    const careCss = fs.readFileSync(path.join(ROOT, 'src', 'components', 'WardrobeCareArchiveSheet.css'), 'utf8');

    assert.ok(gapCss.includes('--hig-nav-bg-opacity'), 'GapAffiliateSheet.css must sync with live opacity token');
    assert.ok(careCss.includes('--hig-nav-bg-opacity'), 'WardrobeCareArchiveSheet.css must sync with live opacity token');

    for (const bad of ['누끼', '모달', '원천 차단', '파편화된', '혁신적', 'FAST PICKUP']) {
      assert.equal(gapTsx.includes(bad), false, `GapAffiliateSheet.tsx must not contain "${bad}"`);
      assert.equal(careTsx.includes(bad), false, `WardrobeCareArchiveSheet.tsx must not contain "${bad}"`);
    }
  });

  it('does not fall back to local partial JSON backup when /account/export fails for signed-in users', () => {
    const careTsx = fs.readFileSync(path.join(ROOT, 'src', 'components', 'WardrobeCareArchiveSheet.tsx'), 'utf8');
    const exportStart = careTsx.indexOf('const handleExportJson = async');
    const exportEnd = careTsx.indexOf('const handleExportCsv =');
    const exportFn = careTsx.slice(exportStart, exportEnd);

    assert.ok(exportStart !== -1 && exportEnd > exportStart, 'should locate handleExportJson');
    assert.ok(
      exportFn.includes('전체 백업을 받지 못했어요. 연결을 확인한 뒤 다시 시도해 주세요.'),
      'should show failure message when /account/export fails or returns no backup'
    );
    assert.match(exportFn, /if \(!payload\) \{[\s\S]*?return;\s*\}\s*\} else \{\s*payload = buildWardrobeJsonBackup/);
  });
});

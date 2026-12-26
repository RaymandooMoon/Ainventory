import assert from 'node:assert/strict';
import fs from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import { describe, it } from 'node:test';
import { runInNewContext } from 'node:vm';
import { analyzeShoppingCandidate } from '../../server/engine.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

describe('In-Store 3-Second Duplicate Check (Stitch Option A) — UI & Opacity Contract', () => {
  it('implements Step 1 one-photo WebP capture, optional vision analysis, and Step 2 Stitch Option A result cards', () => {
    const modalSrc = readRepoFile('src/components/StoreQuickCheckModal.tsx');

    // Step 1: 1-photo Live Camera capture (zero gallery album input) + WebP downscale + category chips
    assert.match(modalSrc, /accept="image\/\*".*capture="environment"|capture="environment"/s);
    assert.match(modalSrc, /data-store-check-camera-input="true"/);
    assert.doesNotMatch(modalSrc, /data-store-check-album-input="true"/);
    assert.match(modalSrc, /image\/webp/);
    assert.match(modalSrc, /runOnDeviceMlCutout/);
    assert.match(modalSrc, /\/garments\/vision-analyze/);
    assert.match(modalSrc, /X-Silent-Permission-Check/);

    for (const chipLabel of ['아우터', '상의', '하의', '신발', '가방']) {
      assert.ok(modalSrc.includes(chipLabel), `Missing category chip "${chipLabel}"`);
    }

    // Core Shopping API endpoints
    assert.match(modalSrc, /apiFetch<ShoppingAnalyzeResponse>\('\/shopping\/analyze'/);
    assert.match(modalSrc, /\/shopping\/history\?closet=/);
    assert.match(modalSrc, /apiFetch\('\/shopping\/decision'/);

    // Step 2: Top Verdict Summary Card + Middle Similar Garments + Lower Pairing Outfits
    assert.match(modalSrc, /방금 찍은 옷/);
    assert.match(modalSrc, /비슷한 옷 \$\{similarCount\}벌 있어요 · 중복도 \$\{maxSim\}%/);
    assert.match(modalSrc, /겹치는 옷이 없어요 · 새로운 스타일/);
    assert.match(modalSrc, /내 옷장 비슷한 옷/);
    assert.match(modalSrc, /analysis\?\.similarItems/);
    assert.match(modalSrc, /resolveAssetUrl\(item\.image_url/);
    assert.match(modalSrc, /\$\{wearCount\}회 착용/);
    assert.match(modalSrc, /내 옷과 어울리는 코디/);
    assert.match(modalSrc, /analysis\?\.pairingOutfits/);
    assert.match(modalSrc, /보유 \$\{items\.length\}벌/);

    // History tab & decision badges
    assert.match(modalSrc, /최근 확인 기록/);
    assert.match(modalSrc, /안 삼/);
    assert.match(modalSrc, /위시 저장/);
    assert.match(modalSrc, /구매/);

    // Sticky bottom 2-button decision bar (Skip & Bought -> Add to Owned Closet, Zero Wishlist / Zero Gallery)
    assert.match(modalSrc, /안 살게요/);
    assert.match(modalSrc, /패스로 기록했어요\. 중복 구매를 막았네요!/);
    assert.match(modalSrc, /decision:\s*'skip'/);
    assert.match(modalSrc, /구매 완료 · 옷장 등록/);
    assert.match(modalSrc, /closet_owner:\s*targetRealCloset/);
    assert.match(modalSrc, /decision:\s*'bought'/);
    assert.doesNotMatch(modalSrc, /data-store-check-album-btn/);
    assert.doesNotMatch(modalSrc, /data-store-check-wishlist-btn/);
    assert.match(modalSrc, /onClosetUpdated\?\.\(/);
    assert.match(modalSrc, /내 옷장에 등록했어요\./);
  });

  it('syncs sheet and floating pill surfaces live with --hig-nav-bg-opacity and --hig-overlay-blur in light & dark themes', () => {
    const css = readRepoFile('src/components/StoreQuickCheckModal.css');

    // Sheet & dark theme opacity sync
    assert.match(
      css,
      /\.store-check-sheet\s*\{[\s\S]*?var\(--hig-nav-bg-opacity,\s*0\.72\)[\s\S]*?blur\(var\(--hig-overlay-blur,\s*8px\)\)/
    );
    assert.match(
      css,
      /\[data-theme='dark'\]\s+\.store-check-sheet[\s\S]*?var\(--hig-nav-bg-opacity,\s*0\.72\)/
    );

    // Floating pills, sticky bar, and quick entry button opacity sync
    assert.match(
      css,
      /\.store-check-floating-pill\s*\{[\s\S]*?var\(--hig-nav-bg-opacity,\s*0\.72\)[\s\S]*?var\(--hig-overlay-blur,\s*8px\)/
    );
    assert.match(
      css,
      /\[data-theme='dark'\]\s+\.store-check-floating-pill[\s\S]*?var\(--hig-nav-bg-opacity,\s*0\.72\)/
    );
    assert.match(
      css,
      /\.store-check-sticky-bar\s*\{[\s\S]*?var\(--hig-nav-bg-opacity,\s*0\.72\)[\s\S]*?var\(--hig-overlay-blur,\s*8px\)/
    );
    assert.match(
      css,
      /\.store-check-entry-btn\s*\{[\s\S]*?min-height:\s*44px[\s\S]*?var\(--hig-nav-bg-opacity,\s*0\.72\)/
    );

    // Scroll snap & tabular numerals
    assert.match(css, /scroll-snap-type:\s*x mandatory/);
    assert.match(css, /font-variant-numeric:\s*tabular-nums/);
  });

  it('upgrades ItemDetailSheet.jsx duplicate panel with similarItems cards, pairingOutfits thumbnails, and Skip/Buy decision calls', () => {
    const detailSrc = readRepoFile('src/components/ItemDetailSheet.jsx');

    assert.match(detailSrc, /dupAnalysis\.similarItems/);
    assert.match(detailSrc, /data-item-dup-similar-card=/);
    assert.match(detailSrc, /resolveAssetUrl\(simItem\.image_url/);
    assert.match(detailSrc, /dupAnalysis\.pairingOutfits/);
    assert.match(detailSrc, /data-item-dup-pairing-card=/);
    assert.match(detailSrc, /\/shopping\/decision/);
    assert.match(detailSrc, /data-item-dup-skip-btn="true"/);
    assert.match(detailSrc, /data-item-dup-buy-btn="true"/);
    assert.match(detailSrc, /안 살게요/);
    assert.match(detailSrc, /구매할게요/);
  });

  it('enforces live-camera 1-photo registration (zero gallery uploads, zero wishlist entry) in AddGarmentModal.jsx', () => {
    const addModalSrc = readRepoFile('src/components/AddGarmentModal.jsx');

    assert.match(addModalSrc, /LivePossessionCamera/);
    assert.match(addModalSrc, /data-live-front-camera-btn="true"/);
    assert.match(addModalSrc, /const requiresBackPhoto = false;/);
    assert.match(addModalSrc, /if \(!frontPreview \|\| \(requiresBackPhoto && !backPreview\)\)/);
    assert.match(addModalSrc, /\.\.\.\(resolvedBackImage \? \{ back_image_data: resolvedBackImage \} : \{\}\)/);
    assert.doesNotMatch(addModalSrc, /data-acq-entry="wishlist_photo"/);
    assert.match(addModalSrc, /앞면 사진 1장만 있으면 바로 등록할 수 있어요\./);
  });

  it('wires permission-guarded monochrome Store Check entry button and StoreQuickCheckModal in WardrobeView.jsx', () => {
    const wardrobeSrc = readRepoFile('src/components/WardrobeView.jsx');

    assert.match(wardrobeSrc, /import StoreQuickCheckModal from '\.\/StoreQuickCheckModal\.tsx';/);
    assert.match(wardrobeSrc, /ScanSearch/);
    assert.match(wardrobeSrc, /data-store-quick-check-btn="true"/);
    assert.match(wardrobeSrc, /매장 확인/);
    assert.match(wardrobeSrc, /Store Check/);
    assert.match(wardrobeSrc, /guardUserPermission\(user,\s*'shopping:write'\)/);
    assert.match(
      wardrobeSrc,
      /<StoreQuickCheckModal[\s\S]*?user=\{user\}[\s\S]*?lang=\{lang\}[\s\S]*?theme=\{theme\}[\s\S]*?garments=\{garments\}[\s\S]*?activeCloset=\{activeCloset\}[\s\S]*?onClosetUpdated=/
    );
  });

  it('computes accurate duplicate matches and pairing outfits via analyzeShoppingCandidate', () => {
    const closet = [
      {
        id: 1,
        name: '차콜 울 싱글 재킷',
        category: 'outer',
        subcategory: 'blazer',
        color_name: '차콜',
        color_hex: '#36383B',
        wear_count: 14,
        price: 280000,
        status: 'active',
        image_url: '/seed/charcoal-jacket.webp',
      },
      {
        id: 2,
        name: '아이보리 코튼 니트',
        category: 'top',
        subcategory: 'knit',
        color_name: '아이보리',
        color_hex: '#F2EFE9',
        wear_count: 11,
        price: 89000,
        status: 'active',
        image_url: '/seed/ivory-knit.webp',
      },
      {
        id: 3,
        name: '블랙 와이드 슬랙스',
        category: 'bottom',
        subcategory: 'slacks',
        color_name: '블랙',
        color_hex: '#161618',
        wear_count: 19,
        price: 110000,
        status: 'active',
        image_url: '/seed/black-slacks.webp',
      },
      {
        id: 4,
        name: '블랙 페니 로퍼',
        category: 'shoes',
        subcategory: 'loafer',
        color_name: '블랙',
        color_hex: '#19191B',
        wear_count: 22,
        price: 190000,
        status: 'active',
        image_url: '/seed/black-loafer.webp',
      },
    ];

    const duplicateResult = analyzeShoppingCandidate(
      {
        name: '매장 차콜 싱글 블레이저',
        category: 'outer',
        subcategory: 'blazer',
        color_name: '차콜',
        color_hex: '#383A3D',
        price: 240000,
      },
      closet
    );

    assert.equal(duplicateResult.similarCount, 1);
    assert.ok(duplicateResult.maxSimilarity >= 80);
    assert.equal(duplicateResult.similarItems[0]?.id, 1);
    assert.ok(duplicateResult.pairingOutfits.length >= 1);
    assert.ok(duplicateResult.pairingOutfits[0].existingItems.length >= 2);

    const freshResult = analyzeShoppingCandidate(
      {
        name: '올리브 나일론 백팩',
        category: 'accessory',
        subcategory: 'bag',
        color_name: '카키',
        color_hex: '#556B2F',
        price: 120000,
      },
      closet
    );

    assert.equal(freshResult.similarCount, 0);
    assert.equal(freshResult.verdict, 'buy');
    assert.ok(freshResult.pairingOutfits.length >= 1);
  });

  it('keeps StoreQuickCheckModal copy compliant with Ainventory Humanizer UI guardrails', () => {
    const modalSrc = readRepoFile('src/components/StoreQuickCheckModal.tsx');
    const forbidden = [
      /누끼/,
      /gemini/i,
      /혁신적/,
      /압도적/,
      /seamless/i,
      /effortlessly/i,
      /cutting-edge/i,
      /—/,
      /→/,
      /[✨🚀👑💎🔥🎉]/u,
    ];

    for (const pattern of forbidden) {
      assert.equal(
        pattern.test(modalSrc),
        false,
        `StoreQuickCheckModal.tsx violated Humanizer guardrail: ${pattern}`
      );
    }
  });

  it('skips unknown-color pairs when computing harmony compatibleCount', () => {
    const closet = [
      { id: 1, name: '미상 하의', category: 'bottom', color_name: '', color_hex: '', status: 'active' },
      { id: 2, name: '공백 신발', category: 'shoes', color_name: '   ', color_hex: '', status: 'active' },
      { id: 3, name: '크림 니트', category: 'top', color_name: '크림', color_hex: '#F2EFE9', status: 'active' },
      { id: 4, name: '블랙 로퍼', category: 'shoes', color_name: '블랙', color_hex: '#161618', status: 'active' },
      { id: 5, name: '화이트 셔츠', category: 'top', color_name: '화이트', color_hex: '#FFFFFF', status: 'active' },
    ];
    const cases = [
      { name: 'empty candidate color', category: 'outer', color_name: '', expected: 0 },
      { name: 'whitespace candidate color', category: 'outer', color_name: '  ', expected: 0 },
      { name: 'navy skips unknown colors and navy-black', category: 'outer', color_name: '네이비', expected: 2 },
      { name: 'black skips unknown colors and black-navy', category: 'outer', color_name: '블랙', expected: 3 },
      { name: 'same-category garment excluded', category: 'top', color_name: '블랙', expected: 1 },
    ];
    for (const tc of cases) {
      const result = analyzeShoppingCandidate(
        {
          name: tc.name,
          category: tc.category,
          subcategory: '',
          color_name: tc.color_name,
          color_hex: '',
          price: 0,
        },
        closet
      );
      assert.equal(result.compatibleCount, tc.expected, tc.name);
    }
  });

  it('parses zone-less UTC history timestamps as UTC ISO instants', () => {
    const modalSrc = readRepoFile('src/components/StoreQuickCheckModal.tsx');
    const start = modalSrc.indexOf('function formatHistoryDate(');
    const end = modalSrc.indexOf('\nfunction buildVerdictPresentation(', start);
    assert.ok(start >= 0 && end > start);

    const seen: string[] = [];
    class TrackingDate extends Date {
      constructor(value: string) {
        super(value);
        seen.push(value);
      }
    }

    const formatHistoryDate = runInNewContext(
      `${stripTypeScriptTypes(modalSrc.slice(start, end))}\n;formatHistoryDate`,
      { Date: TrackingDate }
    ) as (rawDate: string | undefined, lang: string) => string;

    const instant = new Date('2026-12-25T17:00:00Z');
    const expectedEn = instant.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    const expectedKo = instant.toLocaleDateString('ko-KR', { month: 'short', day: 'numeric' });
    assert.equal(formatHistoryDate('2026-12-25 17:00:00', 'en'), expectedEn);
    assert.equal(formatHistoryDate('2026-12-25 17:00:00', 'ko'), expectedKo);
    assert.equal(formatHistoryDate('  2026-12-25 17:00:00.250  ', 'en'), expectedEn);
    assert.equal(formatHistoryDate('2026-12-25T17:00:00Z', 'en'), expectedEn);
    assert.equal(formatHistoryDate('   ', 'en'), '');
    assert.equal(formatHistoryDate(undefined, 'en'), '');
    assert.deepEqual(seen, [
      '2026-12-25T17:00:00Z',
      '2026-12-25T17:00:00Z',
      '2026-12-25T17:00:00.250Z',
      '2026-12-25T17:00:00Z',
    ]);
  });

  it('guards repeat decisions, keeps the subcategory of the picked category, labels Edit Details, and surfaces history load errors', () => {
    const modalSrc = readRepoFile('src/components/StoreQuickCheckModal.tsx');

    assert.match(modalSrc, /if \(decisionBusy \|\| decisionStatus !== null\) return false;/);
    assert.match(modalSrc, /if \(decisionBusy \|\| decisionStatus\?\.type === 'bought'\) return;/);
    assert.match(
      modalSrc,
      /data-store-check-skip-btn="true"\s+disabled=\{decisionBusy !== null \|\| decisionStatus !== null\}/
    );
    assert.match(
      modalSrc,
      /data-store-check-bought-btn="true"\s+disabled=\{decisionBusy !== null \|\| decisionStatus\?\.type === 'bought'\}/
    );
    assert.match(
      modalSrc,
      /setErrorText\(''\);\s*setDecisionStatus\(\(prev\) => \(prev\?\.type === 'skip' \? null : prev\)\);/
    );

    assert.match(modalSrc, /const \[historyError, setHistoryError\] = useState<boolean>\(false\);/);
    assert.match(modalSrc, /setHistoryLoading\(true\);\s*setHistoryError\(false\);/);
    assert.match(modalSrc, /setHistoryItems\(\[\]\);\s*setHistoryError\(true\);/);
    assert.match(modalSrc, /historyError \? \(\s*<div className="store-check-empty-box" role="alert">/);
    assert.match(modalSrc, /확인 기록을 불러오지 못했어요\./);
    assert.match(modalSrc, /Could not load recent checks\./);
    assert.match(modalSrc, /다시 불러오기/);
    assert.match(modalSrc, /Try again/);

    assert.match(modalSrc, /else if \(visionCategory === nextCategory\)/);

    const adjustStart = modalSrc.indexOf('className="store-check-adjust-box"');
    const adjustEnd = modalSrc.indexOf('data-store-check-similar-section="true"', adjustStart);
    assert.ok(adjustStart >= 0 && adjustEnd > adjustStart);
    const adjustBlock = modalSrc.slice(adjustStart, adjustEnd);
    assert.match(
      adjustBlock,
      /className="store-check-chip-row"\s+role="group"\s+aria-label=\{tx\(lang, '카테고리 선택', 'Select category'\)\}/
    );
    assert.match(adjustBlock, /aria-label=\{tx\(lang, '옷 이름', 'Item name'\)\}/);
    assert.match(adjustBlock, /aria-label=\{tx\(lang, '가격 \(원\)', 'Price KRW'\)\}/);
  });

  it('resets analyzing state on close so reopening after closing during cut-out is not stuck busy', () => {
    const modalSrc = readRepoFile('src/components/StoreQuickCheckModal.tsx');
    const closeStart = modalSrc.indexOf('  useEffect(() => {\n    if (!open) {');
    const closeEnd = modalSrc.indexOf('\n  }, [open, abortActiveCutout]);', closeStart);
    assert.ok(closeStart >= 0 && closeEnd > closeStart);
    const closeBody = modalSrc.slice(
      closeStart + '  useEffect(() => {\n'.length,
      closeEnd
    );

    const finallyStart = modalSrc.lastIndexOf('      if (cutoutAbortRef.current === cutoutController) {');
    const finallyEnd = modalSrc.indexOf('\n    }\n  };\n\n  const handleRecompare', finallyStart);
    assert.ok(finallyStart >= 0 && finallyEnd > finallyStart);
    const finallyBody = modalSrc.slice(finallyStart, finallyEnd);

    const runIdRef = { current: 1 };
    const staleRunId = runIdRef.current;
    const cutoutController = { id: 'cutout-1' };
    const cutoutAbortRef = { current: cutoutController as unknown };
    const mountedRef = { current: true };
    let analyzing = true;
    let analyzeStatusText = '색감과 형태를 읽고 있어요...';
    const abortReasons: string[] = [];

    const ctx = {
      open: false,
      runId: staleRunId,
      runIdRef,
      cutoutController,
      cutoutAbortRef,
      mountedRef,
      abortActiveCutout: (reason: string) => {
        abortReasons.push(reason);
        cutoutAbortRef.current = null;
      },
      setAnalyzing: (next: boolean) => {
        analyzing = next;
      },
      setAnalyzeStatusText: (next: string) => {
        analyzeStatusText = next;
      },
    };

    // The effect body may return early, so it runs as a function.
    runInNewContext(stripTypeScriptTypes(`(() => {\n${closeBody}\n})();`), ctx);
    assert.equal(runIdRef.current, 2);
    assert.deepEqual(abortReasons, ['modal_closed']);
    assert.equal(analyzing, false);
    assert.equal(analyzeStatusText, '');

    // Reopen before the old cut-out's finally runs.
    ctx.open = true;
    runInNewContext(stripTypeScriptTypes(finallyBody), ctx);
    assert.equal(analyzing, false);
    assert.equal(analyzeStatusText, '');
  });
});

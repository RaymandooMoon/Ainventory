import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { analyzeShoppingCandidate } from '../../server/engine.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

describe('In-Store 3-Second Duplicate Check (Stitch Option A) — UI & Opacity Contract', () => {
  it('implements Step 1 one-photo WebP capture, optional vision analysis, and Step 2 Stitch Option A result cards', () => {
    const modalSrc = readRepoFile('src/components/StoreQuickCheckModal.tsx');

    // Step 1: 1-photo Camera + Album capture (no back photo required) + WebP downscale + category chips
    assert.match(modalSrc, /accept="image\/\*".*capture="environment"|capture="environment"/s);
    assert.match(modalSrc, /data-store-check-camera-input="true"/);
    assert.match(modalSrc, /data-store-check-album-input="true"/);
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

    // Sticky bottom 2-button decision bar (Skip & Save to Wishlist with 1 photo)
    assert.match(modalSrc, /안 살게요/);
    assert.match(modalSrc, /패스로 기록했어요\. 중복 구매를 막았네요!/);
    assert.match(modalSrc, /decision:\s*'skip'/);
    assert.match(modalSrc, /위시에 담기/);
    assert.match(modalSrc, /closet_owner:\s*effectiveWishlistKey/);
    assert.match(modalSrc, /decision:\s*'wishlist'/);
    assert.match(modalSrc, /onClosetUpdated\?\.\(/);
    assert.match(modalSrc, /위시리스트에 담았어요\./);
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

  it('allows 1-photo front-only Wishlist save in AddGarmentModal.jsx while keeping Real Closet 2-photo validation intact', () => {
    const addModalSrc = readRepoFile('src/components/AddGarmentModal.jsx');

    assert.match(
      addModalSrc,
      /const isWishlistTarget = Boolean\(\s*isWishlistMode \|\| String\(activeCloset \|\| ''\)\.includes\('__wishlist'\)\s*\);/
    );
    assert.match(addModalSrc, /const requiresBackPhoto = !isWishlistTarget;/);
    assert.match(addModalSrc, /if \(!frontPreview \|\| \(requiresBackPhoto && !backPreview\)\)/);
    assert.match(addModalSrc, /위시리스트는 앞면 사진 1장만 있어도 바로 담을 수 있어요\./);
    assert.match(addModalSrc, /Wishlist items only need 1 front photo\./);
    assert.match(addModalSrc, /\.\.\.\(resolvedBackImage \? \{ back_image_data: resolvedBackImage \} : \{\}\)/);
    assert.match(addModalSrc, /data-acq-entry="wishlist_photo"/);
    // Real closet 2-photo rule remains explicitly enforced
    assert.match(addModalSrc, /앞면과 뒷면 사진 2장이 모두 필요합니다\./);
    assert.match(addModalSrc, /앞면과 뒷면 사진 2장을 모두 촬영하거나 선택해 주세요\./);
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
      /<StoreQuickCheckModal[\s\S]*?user=\{user\}[\s\S]*?lang=\{lang\}[\s\S]*?theme=\{theme\}[\s\S]*?garments=\{garments\}[\s\S]*?activeCloset=\{activeCloset\}[\s\S]*?wishlistClosetKey=\{wishlistClosetKey\}[\s\S]*?onClosetUpdated=/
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
});

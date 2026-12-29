import assert from 'node:assert/strict';
import fs from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import { describe, it } from 'node:test';
import { runInNewContext } from 'node:vm';
import { analyzeShoppingCandidate } from '../../server/engine.js';
import {
  isOfflineQueuedGarmentResponse,
  isSavedGarmentResponse,
} from '../../src/services/batchUploadRows.ts';
import { tx } from '../../src/utils/i18n.ts';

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

    // Step 2: Similar Garments (with scanned photo) + Verdict Summary Card + Pairing Outfits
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

  it('keeps the sheet opaque and syncs floating pill surfaces live with --hig-nav-bg-opacity and --hig-overlay-blur in light & dark themes', () => {
    const css = readRepoFile('src/components/StoreQuickCheckModal.css');

    // The sheet is opaque in both themes: page text behind must not show through
    assert.match(
      css,
      /\n\.store-check-sheet\s*\{[^}]*background: rgb\(252, 252, 254\);[^}]*\}/
    );
    assert.match(
      css,
      /\[data-theme='dark'\]\s+\.store-check-sheet\s*\{[^}]*background: rgb\(22, 22, 24\);/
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

  it('handles offline-queued, missing-ok, missing-garment, no-checkId skip, stable create key, and decision-only retry', async () => {
    const modalSrc = readRepoFile('src/components/StoreQuickCheckModal.tsx');
    const skipStart = modalSrc.indexOf('const handleSkipDecision = async');
    const skipEnd = modalSrc.indexOf('const handleRegisterBought = async', skipStart);
    const boughtEnd = modalSrc.indexOf('if (!open) return null;', skipEnd);
    assert.ok(skipStart >= 0 && skipEnd > skipStart && boughtEnd > skipEnd);

    const skipFnSrc = stripTypeScriptTypes(modalSrc.slice(skipStart, skipEnd));
    const boughtFnSrc = stripTypeScriptTypes(modalSrc.slice(skipEnd, boughtEnd));

    assert.match(modalSrc, /const visibleAwardedSkipXp =\s*awardedSkipXp &&\s*result\?\.checkId != null &&\s*awardedSkipXp\.checkId === result\.checkId\s*\? awardedSkipXp\.xp\s*: null;/);
    assert.match(modalSrc, /awardedXp=\{visibleAwardedSkipXp\}/);

    const createHarness = (opts: {
      lang?: 'ko' | 'en';
      checkId?: number | null;
      verdict?: string;
      apiFetch: (path: string, init: Record<string, unknown>) => Promise<unknown>;
    }) => {
      let result: {
        checkId: number | null;
        candidate?: { candidate_name?: string };
        analysis?: { verdict?: string };
      } | null = {
        checkId: opts.checkId === undefined ? 10 : opts.checkId,
        candidate: { candidate_name: '네이비 자켓' },
        ...(opts.verdict ? { analysis: { verdict: opts.verdict } } : {}),
      };
      let decisionBusy: 'skip' | 'bought' | null = null;
      let decisionStatus: { type: string; message: string } | null = null;
      let awardedSkipXp: { checkId: number; xp: number } | null = null;
      let keySeq = 0;
      const toasts: string[] = [];
      const closetUpdates: unknown[] = [];
      const apiCalls: Array<{
        path: string;
        body: Record<string, unknown>;
        headers?: Record<string, string>;
      }> = [];
      const mountedRef = { current: true };
      const runIdRef = { current: 1 };
      const boughtCreateKeyRef: { current: { scope: string; key: string } | null } = { current: null };
      const boughtPendingDecisionRef: {
        current: { scope: string; checkId: number; garment: unknown } | null;
      } = { current: null };

      return {
        skip: async () => {
          const fn = new Function(
            'deps',
            `const {
              decisionBusy, decisionStatus, result, isMemberAccount, apiFetch, isOfflineQueuedGarmentResponse,
              mountedRef, runIdRef, lang, tx, localizeApiMessage, triggerHaptic,
              trackProductEvent, selectedCategory, setDecisionBusy, setDecisionStatus,
              setAwardedSkipXp, showToast,
            } = deps;
            ${skipFnSrc}
            return handleSkipDecision();`
          );
          return fn({
            decisionBusy,
            decisionStatus,
            result,
            isMemberAccount: true,
            apiFetch: async (path: string, init: Record<string, unknown>) => {
              apiCalls.push({
                path,
                body: JSON.parse(String(init.body || '{}')),
                headers: init.headers as Record<string, string> | undefined,
              });
              return opts.apiFetch(path, init);
            },
            isOfflineQueuedGarmentResponse,
            mountedRef,
            runIdRef,
            lang: opts.lang ?? 'en',
            tx,
            localizeApiMessage: (msg: string | undefined) => msg || '',
            triggerHaptic: () => {},
            trackProductEvent: () => {},
            selectedCategory: 'outer',
            setDecisionBusy: (v: typeof decisionBusy) => { decisionBusy = v; },
            setDecisionStatus: (v: typeof decisionStatus) => { decisionStatus = v; },
            setAwardedSkipXp: (v: typeof awardedSkipXp | ((p: typeof awardedSkipXp) => typeof awardedSkipXp)) => {
              awardedSkipXp = typeof v === 'function' ? v(awardedSkipXp) : v;
            },
            showToast: (m: string) => toasts.push(m),
          }) as Promise<boolean>;
        },
        bought: async () => {
          const fn = new Function(
            'deps',
            `const {
              decisionBusy, decisionStatus, selectedCategory, guardUserPermission, user, priceInput,
              candidateName, result, colorName, categoryLabel, processedImage, photoPreview,
              targetRealCloset, subcategory, colorHex, lang, tx, apiFetch,
              isOfflineQueuedGarmentResponse, isSavedGarmentResponse, isMemberAccount,
              mountedRef, runIdRef, onClosetUpdated, triggerHaptic, trackProductEvent,
              localizeApiMessage, setDecisionBusy, setDecisionStatus, showToast,
              boughtCreateKeyRef, boughtPendingDecisionRef, generateClientMutationId,
            } = deps;
            ${boughtFnSrc}
            return handleRegisterBought();`
          );
          return fn({
            decisionBusy,
            decisionStatus,
            selectedCategory: 'outer',
            guardUserPermission: () => true,
            user: { id: 1 },
            priceInput: '100000',
            candidateName: '네이비 자켓',
            result,
            colorName: '네이비',
            categoryLabel: () => 'Jacket',
            processedImage: 'data:image/webp;base64,abc',
            photoPreview: '',
            targetRealCloset: 'closet-1',
            subcategory: 'jacket',
            colorHex: '#112233',
            lang: opts.lang ?? 'en',
            tx,
            apiFetch: async (path: string, init: Record<string, unknown>) => {
              apiCalls.push({
                path,
                body: JSON.parse(String(init.body || '{}')),
                headers: init.headers as Record<string, string> | undefined,
              });
              return opts.apiFetch(path, init);
            },
            isOfflineQueuedGarmentResponse,
            isSavedGarmentResponse,
            isMemberAccount: true,
            mountedRef,
            runIdRef,
            onClosetUpdated: (g: unknown) => closetUpdates.push(g),
            triggerHaptic: () => {},
            trackProductEvent: () => {},
            localizeApiMessage: (msg: string | undefined) => msg || '',
            setDecisionBusy: (v: typeof decisionBusy) => { decisionBusy = v; },
            setDecisionStatus: (v: typeof decisionStatus) => { decisionStatus = v; },
            showToast: (m: string) => toasts.push(m),
            boughtCreateKeyRef,
            boughtPendingDecisionRef,
            generateClientMutationId: () => `mut_store_check_${++keySeq}`,
          }) as Promise<void>;
        },
        switchCheck: (nextCheckId: number | null) => {
          runIdRef.current += 1;
          result = { checkId: nextCheckId, candidate: { candidate_name: '다른 옷' } };
          boughtCreateKeyRef.current = null;
          boughtPendingDecisionRef.current = null;
        },
        state: () => ({
          decisionBusy,
          decisionStatus,
          awardedSkipXp,
          visibleXp:
            awardedSkipXp && result?.checkId != null && awardedSkipXp.checkId === result.checkId
              ? awardedSkipXp.xp
              : null,
          toasts,
          closetUpdates,
          apiCalls,
        }),
      };
    };

    // 0) Signed-in member without checkId sees local-only notice, no XP, no recorded skip, no API call.
    for (const badId of [null, 0, -3]) {
      const localKo = createHarness({ lang: 'ko', checkId: badId, apiFetch: async () => ({ ok: true }) });
      assert.equal(await localKo.skip(), false);
      assert.equal(localKo.state().apiCalls.length, 0);
      assert.equal(localKo.state().decisionStatus?.type, 'local_only');
      assert.equal(localKo.state().decisionStatus?.message, '이번 결과는 기록에 남지 않아요.');
      assert.equal(localKo.state().awardedSkipXp, null);

      const localEn = createHarness({ lang: 'en', checkId: badId, apiFetch: async () => ({ ok: true }) });
      assert.equal(await localEn.skip(), false);
      assert.equal(localEn.state().decisionStatus?.type, 'local_only');
      assert.equal(localEn.state().decisionStatus?.message, 'This result will not be saved to your history.');
      assert.equal(localEn.state().awardedSkipXp, null);
    }

    // 1) Skip offline-queued says waiting for connection, not skipped, awards no XP.
    const skipQueued = createHarness({
      lang: 'ko',
      apiFetch: async () => ({ ok: true, offlineQueued: true, xpAward: { awarded: true, xpDelta: 20 } }),
    });
    assert.equal(await skipQueued.skip(), false);
    assert.equal(skipQueued.state().decisionStatus?.type, 'queued');
    assert.match(skipQueued.state().decisionStatus?.message || '', /연결을 기다리고 있어요/);
    assert.equal(String(skipQueued.state().decisionStatus?.message).includes('패스로 기록했어요'), false);
    assert.equal(skipQueued.state().awardedSkipXp, null);

    // 2) Skip without ok: error with retry, awards no XP.
    for (const badSkip of [null, {}, { ok: false }, { xpAward: { awarded: true, xpDelta: 30 } }]) {
      const skipBad = createHarness({ lang: 'en', apiFetch: async () => badSkip });
      assert.equal(await skipBad.skip(), false);
      assert.equal(skipBad.state().decisionStatus?.type, 'error');
      assert.match(skipBad.state().decisionStatus?.message || '', /try again/i);
      assert.equal(skipBad.state().awardedSkipXp, null);
    }

    // 3) Skip success binds XP to sent checkId and hides it when another check is on screen.
    const skipOk = createHarness({
      lang: 'en',
      checkId: 10,
      apiFetch: async () => ({ ok: true, xpAward: { awarded: true, xpDelta: 25 } }),
    });
    assert.equal(await skipOk.skip(), true);
    assert.deepEqual(skipOk.state().awardedSkipXp, { checkId: 10, xp: 25 });
    assert.equal(skipOk.state().visibleXp, 25);
    skipOk.switchCheck(11);
    assert.equal(skipOk.state().visibleXp, null);

    // 4) Late skip reply for check 10 after switching to check 11 does not alter screen state.
    const lateDeferred: { resolve: ((v: unknown) => void) | null } = { resolve: null };
    const lateSkip = createHarness({
      lang: 'en',
      checkId: 10,
      apiFetch: () => new Promise((resolve) => { lateDeferred.resolve = resolve; }),
    });
    const latePromise = lateSkip.skip();
    lateSkip.switchCheck(11);
    lateDeferred.resolve?.({ ok: true, xpAward: { awarded: true, xpDelta: 40 } });
    assert.equal(await latePromise, false);
    assert.equal(lateSkip.state().awardedSkipXp, null);
    assert.equal(lateSkip.state().decisionStatus, null);

    // 4b) Skipping an unknown verdict records plain skip copy and awards no XP.
    const unknownKo = createHarness({
      lang: 'ko',
      checkId: 12,
      verdict: 'unknown',
      apiFetch: async () => ({ ok: true, xpAward: { awarded: true, xpDelta: 25 } }),
    });
    assert.equal(await unknownKo.skip(), true);
    assert.equal(unknownKo.state().decisionStatus?.message, '안 사기로 기록했어요.');
    assert.equal(unknownKo.state().awardedSkipXp, null);
    assert.equal(unknownKo.state().visibleXp, null);

    const unknownEn = createHarness({
      lang: 'en',
      checkId: 13,
      verdict: 'unknown',
      apiFetch: async () => ({ ok: true, xpAward: { awarded: true, xpDelta: 25 } }),
    });
    assert.equal(await unknownEn.skip(), true);
    assert.equal(unknownEn.state().decisionStatus?.message, 'Marked as skipped.');
    assert.equal(unknownEn.state().awardedSkipXp, null);
    assert.equal(unknownEn.state().visibleXp, null);

    // 5) Add to closet offline-queued says waiting for connection, does not add or log bought decision.
    const addQueued = createHarness({
      lang: 'en',
      apiFetch: async () => ({ garment: { id: -1, offlinePending: true }, offlineQueued: true }),
    });
    await addQueued.bought();
    assert.equal(addQueued.state().decisionStatus?.type, 'queued');
    assert.match(addQueued.state().decisionStatus?.message || '', /waiting for a connection/i);
    assert.equal(String(addQueued.state().decisionStatus?.message).includes('Added to your closet'), false);
    assert.equal(addQueued.state().closetUpdates.length, 0);
    // The check record waits in the same queue behind the garment.
    assert.deepEqual(
      addQueued.state().apiCalls.map((c) => c.path),
      ['/garments', '/shopping/decision']
    );

    // 5b) The garment waits, but the check record failed: only the record can be tried again.
    let recordTries = 0;
    const queuedThenFailed = createHarness({
      lang: 'ko',
      apiFetch: async (reqPath) => {
        if (reqPath === '/garments') return { garment: { id: -1, offlinePending: true }, offlineQueued: true };
        recordTries += 1;
        if (recordTries === 1) throw new Error('refused');
        return { ok: true };
      },
    });
    await queuedThenFailed.bought();
    assert.equal(queuedThenFailed.state().decisionStatus?.type, 'decision_error');
    await queuedThenFailed.bought();
    assert.deepEqual(
      queuedThenFailed.state().apiCalls.map((c) => c.path),
      ['/garments', '/shopping/decision', '/shopping/decision']
    );

    // 6) Add to closet without garment or ok: false shows error with retry, does not update closet or log decision.
    for (const badAdd of [null, {}, { ok: true }, { garment: null }, { garment: { id: 0 } }, { ok: false, garment: { id: 5 } }]) {
      const addBad = createHarness({ lang: 'ko', apiFetch: async () => badAdd });
      await addBad.bought();
      assert.equal(addBad.state().decisionStatus?.type, 'error');
      assert.match(addBad.state().decisionStatus?.message || '', /다시 시도/);
      assert.equal(addBad.state().closetUpdates.length, 0);
      assert.equal(addBad.state().apiCalls.length, 1);
    }

    // 7) Retrying a failed create reuses the same X-Idempotency-Key for the check.
    let createAttempt = 0;
    const retryCreate = createHarness({
      lang: 'ko',
      checkId: 55,
      apiFetch: async (reqPath) => {
        if (reqPath === '/garments') {
          createAttempt += 1;
          if (createAttempt === 1) throw new Error('network drop');
          return { garment: { id: 88 } };
        }
        return { ok: true };
      },
    });
    await retryCreate.bought();
    assert.equal(retryCreate.state().decisionStatus?.type, 'error');
    await retryCreate.bought();
    assert.equal(retryCreate.state().decisionStatus?.type, 'bought');
    assert.equal(retryCreate.state().apiCalls[0].headers?.['X-Idempotency-Key'], 'mut_store_check_1');
    assert.equal(retryCreate.state().apiCalls[1].headers?.['X-Idempotency-Key'], 'mut_store_check_1');

    // 8) Garment saved but decision failed: announces partial save, blocks skip, retries only the decision.
    let decisionAttempt = 0;
    const partialSave = createHarness({
      lang: 'ko',
      checkId: 77,
      apiFetch: async (reqPath) => {
        if (reqPath === '/garments') return { garment: { id: 42 } };
        decisionAttempt += 1;
        if (decisionAttempt === 1) return { ok: false };
        return { ok: true };
      },
    });
    await partialSave.bought();
    assert.equal(partialSave.state().decisionStatus?.type, 'decision_error');
    assert.match(
      partialSave.state().decisionStatus?.message || '',
      /옷장에는 넣었어요\. 확인 기록은 저장하지 못했어요\./
    );
    assert.equal(partialSave.state().closetUpdates.length, 1);
    assert.equal((partialSave.state().closetUpdates[0] as { id: number }).id, 42);
    assert.equal(await partialSave.skip(), false);
    await partialSave.bought();
    assert.equal(partialSave.state().decisionStatus?.type, 'bought');
    assert.equal(partialSave.state().closetUpdates.length, 1);
    assert.deepEqual(
      partialSave.state().apiCalls.map((c) => c.path),
      ['/garments', '/shopping/decision', '/shopping/decision']
    );

    // 9) Garment saved and decision offline-queued reports waiting for the check record.
    const queuedDecision = createHarness({
      lang: 'ko',
      checkId: 78,
      apiFetch: async (reqPath) =>
        reqPath === '/garments' ? { garment: { id: 43 } } : { ok: true, offlineQueued: true },
    });
    await queuedDecision.bought();
    assert.equal(queuedDecision.state().decisionStatus?.type, 'queued');
    assert.match(
      queuedDecision.state().decisionStatus?.message || '',
      /옷장에는 넣었어요\. 확인 기록은 연결되면 저장돼요\./
    );
    assert.equal(queuedDecision.state().closetUpdates.length, 1);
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

    assert.match(modalSrc, /if \(decisionBusy \|\| \(decisionStatus !== null && decisionStatus\.type !== 'error'\)\) return false;/);
    assert.match(modalSrc, /if \(decisionBusy \|\| decisionStatus\?\.type === 'bought' \|\| decisionStatus\?\.type === 'queued'\) return;/);
    assert.match(
      modalSrc,
      /data-store-check-skip-btn="true"\s+disabled=\{comparedInputsChanged \|\| decisionBusy !== null \|\| \(decisionStatus !== null && decisionStatus\.type !== 'error'\)\}/
    );
    assert.match(
      modalSrc,
      /data-store-check-bought-btn="true"\s+disabled=\{\s*comparedInputsChanged \|\|\s*decisionBusy !== null \|\|\s*decisionStatus\?\.type === 'bought' \|\|\s*decisionStatus\?\.type === 'queued'\s*\}/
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
    const adjustEnd = modalSrc.indexOf('data-store-check-pairing-section="true"', adjustStart);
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

  it('includes the compared count in Korean partial-unknown guidance in StoreQuickCheckModal and ItemDetailSheet', () => {
    const modalSrc = readRepoFile('src/components/StoreQuickCheckModal.tsx');
    const start = modalSrc.indexOf('function buildVerdictPresentation(');
    const end = modalSrc.indexOf('\nasync function compressPhotoToWebp(', start);
    assert.ok(start >= 0 && end > start);

    const buildVerdictPresentation = runInNewContext(
      `${stripTypeScriptTypes(modalSrc.slice(start, end))}\n;buildVerdictPresentation`,
      {
        tx,
        localizeGarmentName: (name: string) => name,
        hasKoreanBatchim: () => false,
      }
    ) as (
      analysis: {
        verdict: string;
        comparedCount?: number;
        uncomparedCount?: number;
        summary?: string;
      },
      lang: string
    ) => { pillText: string; guidance: string; isClear: boolean };

    const partialKo = buildVerdictPresentation(
      { verdict: 'unknown', comparedCount: 4, uncomparedCount: 2, summary: '서버 요약' },
      'ko'
    );
    assert.equal(partialKo.isClear, false);
    assert.equal(partialKo.pillText, '2벌은 비교하지 못했어요');
    assert.equal(
      partialKo.guidance,
      '비교한 4벌 가운데 비슷한 옷은 없었어요. 2벌은 종류와 색이 없어 비교하지 못했어요.'
    );

    const partialEn = buildVerdictPresentation(
      { verdict: 'unknown', comparedCount: 4, uncomparedCount: 2 },
      'en'
    );
    assert.equal(
      partialEn.guidance,
      'No close match among the 4 compared. 2 could not be compared because the type and color are missing.'
    );

    const fullyUnknownKo = buildVerdictPresentation(
      { verdict: 'unknown', comparedCount: 0, uncomparedCount: 2, summary: '서버 요약' },
      'ko'
    );
    assert.equal(fullyUnknownKo.guidance, '서버 요약');

    const fullyUnknownFallbackKo = buildVerdictPresentation(
      { verdict: 'unknown', comparedCount: 2, uncomparedCount: 0 },
      'ko'
    );
    assert.equal(fullyUnknownFallbackKo.guidance, '옷 종류나 옷장을 읽지 못해 비교하지 못했어요.');

    const detailSrc = readRepoFile('src/components/ItemDetailSheet.jsx');
    assert.match(
      detailSrc,
      /isPartialUnknownDup\s*\?\s*`비교한 \$\{dupComparedCount\}벌 가운데 비슷한 옷은 없었어요\. \$\{dupUncomparedCount\}벌은 종류와 색이 없어 비교하지 못했어요\.`\s*:\s*dupAnalysis\.summary \|\| '옷 종류나 옷장을 읽지 못해 비교하지 못했어요\.'/
    );
  });

  it('orders Step 2 with stale note, similar garments containing the scanned photo, then verdict pill/advice across skip, consider, and buy verdicts', () => {
    const modalSrc = readRepoFile('src/components/StoreQuickCheckModal.tsx');
    const cssSrc = readRepoFile('src/components/StoreQuickCheckModal.css');

    const resultStart = modalSrc.indexOf('data-store-check-step="result"');
    const footerStart = modalSrc.indexOf('data-store-check-decision-bar="true"', resultStart);
    assert.ok(resultStart >= 0 && footerStart > resultStart);
    const resultBlock = modalSrc.slice(resultStart, footerStart);

    const staleIdx = resultBlock.indexOf('바꾸기 전 내용의 결과예요.');
    const similarIdx = resultBlock.indexOf('data-store-check-similar-section="true"');
    const verdictCardIdx = resultBlock.indexOf('className="store-check-verdict-card"');
    const verdictPillIdx = resultBlock.indexOf('data-store-check-verdict-pill="true"');
    const accordionIdx = resultBlock.indexOf('<StoreQuickCheckA2uiAccordion');
    const statusIdx = resultBlock.indexOf('data-store-check-decision-confirm=');
    const utilityIdx = resultBlock.indexOf('className="store-check-utility-row"');
    const adjustIdx = resultBlock.indexOf('className="store-check-adjust-box"');
    const pairingIdx = resultBlock.indexOf('<section className="store-check-section" data-store-check-pairing-section="true"');

    assert.ok(staleIdx > 0 && staleIdx < similarIdx, 'Stale note must appear above the similar section');
    assert.ok(similarIdx > 0 && similarIdx < verdictCardIdx, 'Similar section must precede the verdict card');
    assert.ok(verdictCardIdx < verdictPillIdx, 'Verdict pill must live inside the verdict card');
    assert.ok(verdictPillIdx < accordionIdx, 'Verdict card must precede the A2UI accordion');
    assert.ok(accordionIdx < statusIdx, 'A2UI accordion must precede decision status banner');
    assert.ok(statusIdx < utilityIdx, 'Decision status banner must precede utility row');
    assert.ok(utilityIdx < adjustIdx, 'Utility row must precede adjust box');
    assert.ok(adjustIdx < pairingIdx, 'Adjust box must precede pairing outfits section');

    const similarEnd = resultBlock.indexOf('</section>', similarIdx);
    const verdictEnd = resultBlock.indexOf('</section>', verdictCardIdx);
    assert.ok(similarEnd > similarIdx && verdictEnd > verdictCardIdx);
    const similarBlock = resultBlock.slice(similarIdx, similarEnd);
    const verdictBlock = resultBlock.slice(verdictCardIdx, verdictEnd);

    assert.match(similarBlock, /className="store-check-scanned-card"/);
    assert.match(similarBlock, /className="store-check-scanned-thumb"/);
    assert.match(similarBlock, /방금 찍은 옷/);
    assert.doesNotMatch(verdictBlock, /store-check-scanned-/);
    assert.doesNotMatch(verdictBlock, /바꾸기 전 내용의 결과예요\./);
    assert.match(verdictBlock, /role="status"\s+aria-live="polite"/);

    // Unknown verdicts omit the duplicate empty-box message so reason text appears once in the verdict card.
    assert.match(similarBlock, /\) : !isUnknownVerdict \? \(/);
    assert.doesNotMatch(similarBlock, /비교한 옷 가운데 비슷한 옷은 없었어요\./);
    assert.doesNotMatch(similarBlock, /비교하지 못했어요\. 옷장이나 옷 종류를 확인한 뒤 다시 비교해 주세요\./);

    // Heading hierarchy stays sensible inside Step 2 (h3 sections under modal h2).
    const hTags = [...resultBlock.matchAll(/<h([1-6])\b/g)].map((m) => Number(m[1]));
    assert.deepEqual(hTags, [3, 3]);

    // Highlight scroll uses block: 'nearest' and honors prefers-reduced-motion.
    assert.match(
      modalSrc,
      /onHighlightSimilarGarment=\{\(gid\) => \{[\s\S]*?prefers-reduced-motion:\s*reduce[\s\S]*?block:\s*'nearest'/
    );

    // Same Step 2 layout applies identically to skip, consider, and buy verdicts.
    const presStart = modalSrc.indexOf('function buildVerdictPresentation(');
    const presEnd = modalSrc.indexOf('\nasync function compressPhotoToWebp(', presStart);
    assert.ok(presStart >= 0 && presEnd > presStart);
    const buildVerdictPresentation = runInNewContext(
      `${stripTypeScriptTypes(modalSrc.slice(presStart, presEnd))}\n;buildVerdictPresentation`,
      {
        tx,
        localizeGarmentName: (name: string) => name,
        hasKoreanBatchim: () => false,
      }
    ) as (
      analysis: {
        verdict: string;
        similarCount: number;
        maxSimilarity: number;
        similarItems?: Array<{ id: number; name: string }>;
      },
      lang: string
    ) => { pillText: string; guidance: string; isClear: boolean };

    for (const verdict of ['skip', 'consider', 'buy'] as const) {
      const presentation = buildVerdictPresentation(
        verdict === 'buy'
          ? { verdict, similarCount: 0, maxSimilarity: 18, similarItems: [] }
          : {
              verdict,
              similarCount: 1,
              maxSimilarity: verdict === 'skip' ? 88 : 72,
              similarItems: [{ id: 1, name: '차콜 울 니트' }],
            },
        'ko'
      );
      assert.ok(presentation.pillText.length > 0, `Expected pillText for ${verdict}`);
      assert.ok(presentation.guidance.length > 0, `Expected guidance for ${verdict}`);
    }
    assert.doesNotMatch(resultBlock, /verdict\s*===\s*'(?:skip|consider|buy)'/);

    // 360px phone layout: scanned card (112px) + gap (12px) + first card (162px) = 286px <= 318px body inner width.
    assert.match(cssSrc, /\.store-check-compare-row\s*\{[\s\S]*?gap:\s*12px;/);
    assert.match(cssSrc, /\.store-check-scanned-card\s*\{[\s\S]*?flex:\s*0 0 112px;/);
    assert.match(cssSrc, /\.store-check-item-card\s*\{[\s\S]*?flex:\s*0 0 162px;/);
    assert.match(cssSrc, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
    assert.match(
      cssSrc,
      /\[data-theme='dark'\]\s+\.store-check-scanned-card[\s\S]*?var\(--hig-nav-bg-opacity,\s*0\.72\)/
    );
    assert.match(
      cssSrc,
      /\[data-theme='dark'\]\s+\.store-check-stale-note\.is-top[\s\S]*?var\(--hig-nav-bg-opacity,\s*0\.72\)/
    );
  });
});

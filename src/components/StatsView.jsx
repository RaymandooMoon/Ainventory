import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronRight,
  Moon,
  Palette,
  Plus,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Sun,
} from 'lucide-react';
import { isDefiniteClientRefusal } from '../services/batchUploadRows.ts';
import {
  countEffectiveCalendarLogs,
  hasDemoOutfitOnlyWearLogs,
  hasUnresolvedWearCounts,
} from '../services/demoCalendarStore.ts';
import {
  classifyGapWishlistSaveResponse,
  createGapWishlistAttemptStore,
  getOrCreateGapWishlistAttempt,
  markGapWishlistAttemptStatus,
  resolveGapQueueSyncOutcome,
  shouldNavigateAfterGapSave,
} from '../services/gapWishlistSave.ts';
import { translateSubTypeLabel } from '../services/skinToneAnalyzer.ts';
import { analyzeWardrobeGaps } from '../services/wardrobeGapEngine.ts';
import { apiFetch, formatKRW, hasUserPermission, isSiteDemoUser } from '../utils/api.ts';
import { guardUserPermission } from '../utils/accessControl.ts';
import { localizeApiMessage, localizeMaterialLabel, tx } from '../utils/i18n.ts';
import { generateClientMutationId, subscribeOfflineSync } from '../utils/offlineSync.ts';
import { trackProductEvent } from '../utils/productTelemetry.ts';
import { computeWardrobeUtilization } from '../utils/wardrobeUtilization.ts';
import AppHeaderBrand from './common/AppHeaderBrand.tsx';
import { TopRightUtilityActions } from './common/AppUI.jsx';
import {
  MostWornRankingCard,
  UnwornSleeperCard,
} from './stats/StatsEditorialRankings.jsx';
import {
  ColorSpectrumWidget,
  InteractiveCompositionWidget,
  WardrobeHeroSummaryCard,
} from './stats/StatsSvgWidgets.jsx';
import GapAffiliateSheet from './GapAffiliateSheet.tsx';
import ResaleListingKitModal from './ResaleListingKitModal.tsx';
import './stats/statsBento.css';

export default function StatsView({
  user,
  activeCloset,
  garments: closetGarments = [],
  outfits: outfitsProp = [],
  outfitsLoading: outfitsLoadingProp = false,
  outfitsFailed: outfitsFailedProp = false,
  onRetryOutfits,
  theme,
  lang = 'ko',
  skinProfile,
  bodySpec,
  onOpenProfile,
  onOpenSkinToneModal,
  onToggleTheme,
  onOpenAccount,
  onSelectGarment,
  onStyleGarment,
  onOpenOutfits,
  onOpenResaleKit,
  onGarmentUpdated,
  onRequestPremiumFeature,
  showToast,
  onStatsViewed,
}) {
  const handleGuardedSelectGarment = (garment) => {
    if (!guardUserPermission(user, 'btn:stats:detail')) return;
    onSelectGarment?.(garment);
  };
  const handlePremiumSleeperSelect = (garment) => {
    if (!guardUserPermission(user, 'btn:stats:detail')) return;
    if (onRequestPremiumFeature) {
      onRequestPremiumFeature('wardrobe_analytics', () => onSelectGarment?.(garment));
      return;
    }
    onSelectGarment?.(garment);
  };
  const [wearLogCount, setWearLogCount] = useState(0);
  const [analytics, setAnalytics] = useState(null);
  const [resaleGarment, setResaleGarment] = useState(null);
  const [gapPanelOpen, setGapPanelOpen] = useState(true);
  const [gapSheetKey, setGapSheetKey] = useState(null);
  const [savedGapKeys, setSavedGapKeys] = useState(/** @type {Record<string, boolean>} */ ({}));
  const [queuedGapKeys, setQueuedGapKeys] = useState(/** @type {Record<string, boolean>} */ ({}));
  const [savingGapKey, setSavingGapKey] = useState(/** @type {string | null} */ (null));
  const [gapSaveError, setGapSaveError] = useState(
    /** @type {{ key: string, message: string } | null} */ (null)
  );
  const savingGapKeyRef = useRef(/** @type {string | null} */ (null));
  const savedGapKeysRef = useRef(/** @type {Record<string, boolean>} */ ({}));
  const queuedGapKeysRef = useRef(/** @type {Record<string, boolean>} */ ({}));
  const mountedRef = useRef(true);
  const langRef = useRef(lang);
  const accountScopeKey = `${user?.id === null || user?.id === undefined ? '' : String(user.id).trim()}:${user?.wishlistClosetKey || ''}`;
  const accountScopeRef = useRef(accountScopeKey);
  const accountEpochRef = useRef(0);
  const gapSheetSessionRef = useRef(0);
  const gapSheetKeyRef = useRef(/** @type {string | null} */ (null));
  const gapAttemptsRef = useRef(createGapWishlistAttemptStore());

  useEffect(() => {
    langRef.current = lang;
  }, [lang]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (accountScopeRef.current === accountScopeKey) return;
    accountScopeRef.current = accountScopeKey;
    accountEpochRef.current += 1;
    gapSheetSessionRef.current += 1;
    gapSheetKeyRef.current = null;
    savingGapKeyRef.current = null;
    savedGapKeysRef.current = {};
    queuedGapKeysRef.current = {};
    gapAttemptsRef.current.clear();
    setGapSheetKey(null);
    setSavedGapKeys({});
    setQueuedGapKeys({});
    setSavingGapKey(null);
    setGapSaveError(null);
  }, [accountScopeKey]);

  const getGapSaveFallbackError = (activeLang) =>
    tx(
      activeLang,
      '위시리스트에 저장하지 못했어요. 잠시 후 다시 시도해 주세요.',
      'Could not save to your wishlist. Please try again.'
    );

  const formatGapSaveErrorMessage = (err, activeLang) => {
    const rawDetail = localizeApiMessage(err?.message, activeLang);
    const fallbackError = getGapSaveFallbackError(activeLang);
    const needsRetryHint = rawDetail && !/다시\s*시도|try\s*again/i.test(rawDetail);
    return rawDetail
      ? needsRetryHint
        ? tx(
            activeLang,
            `${rawDetail} 잠시 후 다시 시도해 주세요.`,
            `${rawDetail} Please try again.`
          )
        : rawDetail
      : fallbackError;
  };

  useEffect(() => {
    return subscribeOfflineSync((state) => {
      const queuedKeys = Object.keys(queuedGapKeysRef.current).filter(
        (k) => queuedGapKeysRef.current[k]
      );
      const outcome = resolveGapQueueSyncOutcome(state, queuedKeys);
      if (outcome === 'none' || outcome === 'pending') return;
      const epoch = accountEpochRef.current;

      if (outcome === 'saved') {
        const nextSaved = { ...savedGapKeysRef.current };
        for (const key of queuedKeys) {
          nextSaved[key] = true;
          gapAttemptsRef.current.delete(key);
        }
        savedGapKeysRef.current = nextSaved;
        queuedGapKeysRef.current = {};
        setSavedGapKeys(nextSaved);
        setQueuedGapKeys({});
        setGapSaveError((prev) => (prev && queuedKeys.includes(prev.key) ? null : prev));
        return;
      }

      if (outcome === 'rejected') {
        const errorMessage = getGapSaveFallbackError(langRef.current);
        const nextQueued = { ...queuedGapKeysRef.current };
        for (const key of queuedKeys) {
          delete nextQueued[key];
          // Keep the frozen mutation id as unknown so retrying cannot duplicate a saved item.
          markGapWishlistAttemptStatus(gapAttemptsRef.current, key, 'unknown');
        }
        queuedGapKeysRef.current = nextQueued;
        setQueuedGapKeys(nextQueued);
        const lastKey = queuedKeys[queuedKeys.length - 1];
        if (lastKey) {
          setGapSaveError({ key: lastKey, message: errorMessage });
        }
        return;
      }

      void (async () => {
        for (const key of queuedKeys) {
          if (!mountedRef.current || accountEpochRef.current !== epoch) return;
          const attempt = gapAttemptsRef.current.get(key);
          if (!attempt) continue;
          try {
            const res = await apiFetch('/garments', {
              method: 'POST',
              headers: { 'X-Idempotency-Key': attempt.mutationId },
              body: attempt.payloadJson,
            });
            if (!mountedRef.current || accountEpochRef.current !== epoch) return;
            const status = classifyGapWishlistSaveResponse(res);
            if (status === 'saved') {
              gapAttemptsRef.current.delete(key);
              const nextQueued = { ...queuedGapKeysRef.current };
              delete nextQueued[key];
              queuedGapKeysRef.current = nextQueued;
              const nextSaved = { ...savedGapKeysRef.current, [key]: true };
              savedGapKeysRef.current = nextSaved;
              setQueuedGapKeys(nextQueued);
              setSavedGapKeys(nextSaved);
              setGapSaveError((prev) => (prev?.key === key ? null : prev));
            } else if (status === 'failed') {
              markGapWishlistAttemptStatus(gapAttemptsRef.current, key, 'unknown');
              const nextQueued = { ...queuedGapKeysRef.current };
              delete nextQueued[key];
              queuedGapKeysRef.current = nextQueued;
              setQueuedGapKeys(nextQueued);
              setGapSaveError({ key, message: getGapSaveFallbackError(langRef.current) });
            }
          } catch (err) {
            if (!mountedRef.current || accountEpochRef.current !== epoch) return;
            if (isDefiniteClientRefusal(err)) {
              gapAttemptsRef.current.delete(key);
            } else {
              markGapWishlistAttemptStatus(gapAttemptsRef.current, key, 'unknown');
            }
            const nextQueued = { ...queuedGapKeysRef.current };
            delete nextQueued[key];
            queuedGapKeysRef.current = nextQueued;
            setQueuedGapKeys(nextQueued);
            setGapSaveError({
              key,
              message: formatGapSaveErrorMessage(err, langRef.current),
            });
          }
        }
      })();
    });
  }, []);

  const closetOwner = activeCloset || closetGarments[0]?.closet_owner || 'sample';
  const isSiteDemo = isSiteDemoUser(user);
  const canViewStats = hasUserPermission(user, 'menu:stats');
  const onStatsViewedRef = useRef(onStatsViewed);
  useEffect(() => {
    onStatsViewedRef.current = onStatsViewed;
  }, [onStatsViewed]);
  useEffect(() => {
    if (!canViewStats) return;
    onStatsViewedRef.current?.();
  }, [canViewStats]);

  const outfitsFailed = Boolean(outfitsFailedProp);
  const outfitsLoading = Boolean(outfitsLoadingProp) || outfitsFailed;
  const activeOutfits = outfitsLoading || !Array.isArray(outfitsProp) ? [] : outfitsProp;
  const activeOutfitCount = activeOutfits.length;
  const hasOutfitOnlyWearLogs = useMemo(
    () => (isSiteDemo && outfitsLoading ? hasDemoOutfitOnlyWearLogs(closetOwner) : false),
    [isSiteDemo, outfitsLoading, closetOwner]
  );
  const garments = closetGarments;
  const utilizationLoading =
    hasUnresolvedWearCounts(garments) ||
    (isSiteDemo && outfitsLoading && hasOutfitOnlyWearLogs);

  useEffect(() => {
    let cancelled = false;
    const q = encodeURIComponent(closetOwner);
    (async () => {
      try {
        const [calRes, analyticsRes] = await Promise.all([
          // 사이트 데모 계정은 캘린더와 동일하게 브라우저 저장 기록을 기준으로 집계합니다.
          isSiteDemo
            ? Promise.resolve({ logs: [] })
            : apiFetch(`/calendar?closet=${q}`),
          apiFetch(`/analytics?closet=${q}`).catch(() => null),
        ]);
        if (cancelled) return;
        setWearLogCount(
          countEffectiveCalendarLogs({
            isSiteDemo,
            closetOwner,
            serverLogCount: Array.isArray(calRes?.logs) ? calRes.logs.length : 0,
          })
        );
        setAnalytics(analyticsRes || null);
      } catch {
        if (!cancelled) {
          setWearLogCount(
            countEffectiveCalendarLogs({
              isSiteDemo,
              closetOwner,
              serverLogCount: 0,
            })
          );
          setAnalytics(null);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [closetOwner, garments.length, isSiteDemo]);

  const savedMoney = Math.max(0, Number(analytics?.savedMoney) || 0);
  const passedCount = Math.max(0, Number(analytics?.passedCount) || 0);
  const { wornCount: wornItemsCount, utilizationPct } = useMemo(
    () => computeWardrobeUtilization(garments),
    [garments]
  );
  const ringRadius = 34;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringDashOffset = ringCircumference * (1 - Math.max(0, Math.min(1, utilizationPct / 100)));

  const gapPool = useMemo(() => analyzeWardrobeGaps(garments, 7), [garments]);
  const gapRecommendations = useMemo(() => gapPool.slice(0, 3), [gapPool]);

  const gapHintText = useMemo(() => {
    const topGap = gapRecommendations[0];
    if (topGap) {
      return tx(
        lang,
        `${topGap.titleKo} 1벌이면 새 코디 +${topGap.unlockOutfitsCount}개가 열려요`,
        `1 ${topGap.titleEn} unlocks +${topGap.unlockOutfitsCount} new outfits`
      );
    }
    return tx(
      lang,
      `현재 보유 ${garments.length}벌 기준 · 잠자는 옷부터 오늘 코디에 연결해 보세요`,
      `Based on ${garments.length} items · Start styling your unworn pieces today`
    );
  }, [gapRecommendations, garments.length, lang]);

  /**
   * @param {any} rec
   * @returns {Promise<import('../services/gapWishlistSave.ts').GapWishlistSaveStatus | undefined>}
   */
  const handleSaveGapToWishlist = async (rec) => {
    if (!rec?.key || savingGapKeyRef.current) return undefined;
    if (savedGapKeysRef.current[rec.key] || savedGapKeys[rec.key]) {
      return 'saved';
    }
    if (queuedGapKeysRef.current[rec.key] || queuedGapKeys[rec.key]) {
      showToast?.(
        tx(
          lang,
          '이미 전송 대기 중이에요. 인터넷에 연결되면 위시리스트에 저장돼요.',
          'Already waiting to be sent. It will save to your wishlist when you are back online.'
        )
      );
      return 'queued';
    }
    trackProductEvent('gap_rec_clicked', {
      gapKey: rec.key,
      category: rec.category,
      unlockOutfitsCount: rec.unlockOutfitsCount,
    });
    const targetWishlist = user?.wishlistClosetKey;
    if (!targetWishlist) {
      const errorMessage = tx(
        lang,
        '위시리스트를 찾지 못했어요. 로그인 상태를 확인한 뒤 다시 시도해 주세요.',
        'No wishlist was found. Check your sign-in status and try again.'
      );
      setGapSaveError({ key: rec.key, message: errorMessage });
      showToast?.(errorMessage);
      return 'failed';
    }
    const epoch = accountEpochRef.current;
    const payloadJson = JSON.stringify({
      closet_owner: targetWishlist,
      name: lang === 'en' ? rec.titleEn : rec.titleKo,
      category: rec.category,
      subcategory: rec.subcategory,
      color_name: lang === 'en' ? rec.colorNameEn : rec.colorNameKo,
      color_hex: rec.colorHex,
      fabric: rec.fabric,
      price: rec.estimatedPriceKrw,
      seasons: rec.seasons,
      wishlist_priority: 'high',
      notes: tx(
        lang,
        `옷장 결품 추천 (+${rec.unlockOutfitsCount}개 새 코디)`,
        `Wardrobe Gap Pick (+${rec.unlockOutfitsCount} new outfits)`
      ),
    });
    const attempt = getOrCreateGapWishlistAttempt({
      store: gapAttemptsRef.current,
      gapKey: rec.key,
      scopeKey: accountScopeKey,
      payloadJson,
      createMutationId: generateClientMutationId,
    });
    savingGapKeyRef.current = rec.key;
    setSavingGapKey(rec.key);
    setGapSaveError(null);
    try {
      const res = await apiFetch('/garments', {
        method: 'POST',
        headers: { 'X-Idempotency-Key': attempt.mutationId },
        body: attempt.payloadJson,
      });
      if (!mountedRef.current || accountEpochRef.current !== epoch) return 'failed';
      const outcome = classifyGapWishlistSaveResponse(res);
      if (outcome === 'queued') {
        markGapWishlistAttemptStatus(gapAttemptsRef.current, rec.key, 'queued');
        queuedGapKeysRef.current = { ...queuedGapKeysRef.current, [rec.key]: true };
        setQueuedGapKeys((prev) => ({ ...prev, [rec.key]: true }));
        showToast?.(
          tx(
            lang,
            '전송 대기 중이에요. 인터넷에 연결되면 위시리스트에 저장돼요.',
            'Waiting to be sent. It will be saved to your wishlist when you are back online.'
          )
        );
        return 'queued';
      }
      if (outcome !== 'saved') {
        markGapWishlistAttemptStatus(gapAttemptsRef.current, rec.key, 'unknown');
        const errorMessage = getGapSaveFallbackError(lang);
        setGapSaveError({ key: rec.key, message: errorMessage });
        showToast?.(errorMessage);
        return 'failed';
      }
      gapAttemptsRef.current.delete(rec.key);
      savedGapKeysRef.current = { ...savedGapKeysRef.current, [rec.key]: true };
      setSavedGapKeys((prev) => ({ ...prev, [rec.key]: true }));
      return 'saved';
    } catch (err) {
      if (!mountedRef.current || accountEpochRef.current !== epoch) return 'failed';
      if (isDefiniteClientRefusal(err)) {
        gapAttemptsRef.current.delete(rec.key);
      } else {
        markGapWishlistAttemptStatus(gapAttemptsRef.current, rec.key, 'unknown');
      }
      const errorMessage = formatGapSaveErrorMessage(err, lang);
      setGapSaveError({ key: rec.key, message: errorMessage });
      showToast?.(errorMessage);
      return 'failed';
    } finally {
      if (accountEpochRef.current === epoch) {
        savingGapKeyRef.current = null;
        if (mountedRef.current) setSavingGapKey(null);
      }
    }
  };

  const diagnosisLabel =
    lang === 'en'
      ? translateSubTypeLabel(skinProfile?.subTypeLabelKo, skinProfile?.personalColor)
      : skinProfile?.subTypeLabelKo || '가을 웜 뮤트';

  const swatchHex = skinProfile?.skinToneHex || '#DFBA9B';

  return (
    <section className="hig-screen-container" aria-label="Stats">
      <header className="hig-top-bar">
        <div className="hig-top-bar-left ui-nav-utility-group">
          <button
            type="button"
            className="hig-circle-icon-btn is-subtle"
            onClick={onToggleTheme}
            aria-label={
              theme === 'dark'
                ? tx(lang, '라이트 모드로 전환', 'Switch to Light Mode')
                : tx(lang, '다크 모드로 전환', 'Switch to Dark Mode')
            }
          >
            {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
          </button>
        </div>
        <div className="hig-top-bar-titles">
          <AppHeaderBrand effectiveTheme={theme} lang={lang} />
        </div>
        <div className="hig-top-bar-actions">
          <TopRightUtilityActions
            skinProfile={skinProfile}
            lang={lang}
            onOpenProfile={onOpenProfile}
            onOpenAccount={onOpenAccount}
          />
        </div>
      </header>

      <div className="hig-sub-header-row">
        <h1 className="hig-screen-title hig-sub-screen-title">
          {tx(lang, '내 옷장 리포트', 'WARDROBE REPORT')}
        </h1>
        <span className="hig-item-count tabular-nums">
          {tx(lang, `${garments.length}벌 보유`, `${garments.length} ITEMS`)}
        </span>
      </div>

      <div className="stats-bento-grid">
        {/* 0. Stitch UI-2 Variant B: Split Mindful Savings KPI + Utilization Ring + Wave 3 Gap Picks */}
        <div className="stats-span-12 stats-mindful-wrap" data-stats-mindful-bento="true">
          <div className="stats-mindful-split">
            <article className="stats-mindful-card" data-stats-savings-card="true">
              <span className="stats-mindful-label">
                {tx(lang, '중복 방지 절약액', 'Mindful Savings')}
              </span>
              <strong className="stats-mindful-value" data-stats-saved-money="true">
                {savedMoney > 0 ? formatKRW(savedMoney) : tx(lang, '0원', '₩0')}
              </strong>
              <span className="stats-mindful-note">
                <ShieldCheck size={14} aria-hidden="true" />
                <span>
                  {passedCount > 0
                    ? tx(lang, `매장 패스 ${passedCount}건 방어`, `${passedCount} duplicates avoided`)
                    : tx(lang, '매장 빠른 확인 연동 중', 'Synced with Store Check')}
                </span>
              </span>
            </article>

            <article
              className="stats-mindful-card"
              data-stats-utilization-card="true"
              aria-busy={utilizationLoading || undefined}
            >
              <span className="stats-mindful-label">
                {tx(lang, '옷장 활용률', 'Closet Utilization')}
              </span>
              <div className="stats-mini-ring-wrap">
                <svg className="stats-mini-ring-svg" viewBox="0 0 84 84" aria-hidden="true">
                  <circle
                    cx="42"
                    cy="42"
                    r={ringRadius}
                    fill="none"
                    stroke="var(--bg-tertiary)"
                    strokeWidth="7"
                  />
                  {!utilizationLoading && (
                    <circle
                      cx="42"
                      cy="42"
                      r={ringRadius}
                      fill="none"
                      stroke="var(--ink-primary)"
                      strokeWidth="7"
                      strokeLinecap="round"
                      strokeDasharray={ringCircumference}
                      strokeDashoffset={ringDashOffset}
                    />
                  )}
                </svg>
                <strong className="stats-mini-ring-pct">
                  {utilizationLoading ? '–' : `${utilizationPct}%`}
                </strong>
              </div>
              <span className="stats-mindful-note" style={{ justifyContent: 'center' }}>
                {utilizationLoading
                  ? tx(lang, '착용 기록 확인 전', 'Wear logs not checked yet')
                  : tx(
                      lang,
                      `${wornItemsCount} / ${garments.length}벌 착용 완료`,
                      `${wornItemsCount} / ${garments.length} worn`
                    )}
              </span>
              {utilizationLoading && outfitsFailed && (
                <button
                  type="button"
                  className="stats-gap-teaser-strip"
                  style={{ minHeight: 44, justifyContent: 'center' }}
                  onClick={() => onRetryOutfits?.()}
                >
                  {tx(lang, '다시 시도', 'Try again')}
                </button>
              )}
            </article>
          </div>

          <button
            type="button"
            className="stats-gap-teaser-strip"
            data-stats-gap-teaser="true"
            aria-expanded={gapPanelOpen}
            onClick={() => setGapPanelOpen((prev) => !prev)}
          >
            <span className="stats-gap-teaser-left">
              <Sparkles size={15} aria-hidden="true" />
              <span className="stats-gap-teaser-tag">{tx(lang, '결품 추천', 'Gap Picks')}</span>
              <span>{gapHintText}</span>
            </span>
            <ChevronRight
              size={16}
              aria-hidden="true"
              style={{
                transform: gapPanelOpen ? 'rotate(90deg)' : 'none',
                transition: 'transform 0.2s ease',
              }}
            />
          </button>

          {gapPanelOpen && gapRecommendations.length > 0 ? (
            <div className="stats-gap-grid" data-stats-gap-cards="true">
              {gapRecommendations.map((rec) => {
                const isSaved = Boolean(savedGapKeys[rec.key]);
                const isQueued = !isSaved && Boolean(queuedGapKeys[rec.key]);
                return (
                  <article key={rec.key} className="stats-gap-card" data-gap-rec-key={rec.key}>
                    <div className="stats-gap-card-top">
                      <span className="stats-gap-swatch-row">
                        <span
                          className="stats-gap-swatch"
                          style={{ backgroundColor: rec.colorHex }}
                          aria-hidden="true"
                        />
                        <span className="stats-sleeper-cat">
                          {lang === 'en' ? rec.colorNameEn : rec.colorNameKo} ·{' '}
                          {localizeMaterialLabel(rec.fabric, lang)}
                        </span>
                      </span>
                      <span className="stats-gap-unlock-pill">
                        {tx(lang, `+${rec.unlockOutfitsCount} 코디`, `+${rec.unlockOutfitsCount} looks`)}
                      </span>
                    </div>
                    <h3 className="stats-gap-card-title">
                      {lang === 'en' ? rec.titleEn : rec.titleKo}
                    </h3>
                    <p className="stats-gap-card-reason">
                      {lang === 'en' ? rec.reasonEn : rec.reasonKo}
                    </p>
                    <div className="stats-gap-card-foot">
                      <span className="stats-gap-price">
                        {tx(lang, `예상 ${formatKRW(rec.estimatedPriceKrw)}`, `Est. ${formatKRW(rec.estimatedPriceKrw)}`)}
                      </span>
                      <div className="stats-gap-card-actions">
                        <button
                          type="button"
                          className="stats-gap-explore-btn"
                          data-gap-open-sheet-btn={rec.key}
                          onClick={() => {
                            gapSheetSessionRef.current += 1;
                            gapSheetKeyRef.current = rec.key;
                            setGapSheetKey(rec.key);
                          }}
                        >
                          <span>{tx(lang, '제휴 탐색', 'Explore')}</span>
                          <ChevronRight size={12} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className={`stats-gap-wish-btn ${isSaved ? 'is-saved' : ''}`}
                          data-gap-save-btn={rec.key}
                          disabled={savingGapKey === rec.key || isSaved || isQueued}
                          onClick={() => void handleSaveGapToWishlist(rec)}
                        >
                          {isSaved ? <Check size={13} /> : <Plus size={13} />}
                          <span>
                            {isSaved
                              ? tx(lang, '위시에 담김', 'In Wishlist')
                              : isQueued
                                ? tx(lang, '전송 대기 중', 'Waiting to send')
                                : tx(lang, '위시에 후보 담기', 'Add to Wishlist')}
                          </span>
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : null}
        </div>

        {/* 1. Wardrobe Vitality Hero Card + Utilization Gauge Ring (Span 7) */}
        {outfitsFailed ? (
          <div
            className="stats-span-7"
            style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)', minWidth: 0 }}
          >
            <WardrobeHeroSummaryCard
              garments={garments}
              activeOutfitCount={/** @type {any} */ ('–')}
              wearLogCount={wearLogCount}
              lang={lang}
              bentoIndex={0}
              utilizationLoading={utilizationLoading}
            />
            {!utilizationLoading && (
              <button
                type="button"
                className="stats-gap-teaser-strip"
                style={{ minHeight: 44, justifyContent: 'center' }}
                onClick={() => onRetryOutfits?.()}
              >
                {tx(lang, '코디 수를 불러오지 못했어요 · 다시 시도', 'Could not load outfits · Try again')}
              </button>
            )}
          </div>
        ) : (
          <WardrobeHeroSummaryCard
            garments={garments}
            activeOutfitCount={activeOutfitCount}
            wearLogCount={wearLogCount}
            lang={lang}
            bentoIndex={0}
            utilizationLoading={utilizationLoading}
          />
        )}

        {/* 2. Personal Palette & Body Profile Card (Span 5 — preserves .hig-stats-skin-card contract) */}
        <div
          className="hig-stats-skin-card stats-bento-profile stats-span-5"
          style={{ '--bento-idx': 1 }}
        >
          <div className="stats-card-head">
            <div className="stats-title-stack">
              <span className="stats-eyebrow">
                {tx(lang, '퍼스널 톤 · 체형 스펙', 'PERSONAL PALETTE & FIT')}
              </span>
              <h2 className="stats-card-title">
                {tx(lang, '아틀리에 피팅 프로필', 'Atelier Fitting Profile')}
              </h2>
            </div>
            <span className="stats-glass-pill tabular-nums">{swatchHex}</span>
          </div>

          <div className="hig-stats-skin-info">
            <span
              className="hig-stats-skin-swatch"
              style={{ backgroundColor: swatchHex }}
            />
            <div>
              <strong className="hig-stats-skin-title">{diagnosisLabel}</strong>
              <span className="hig-stats-skin-sub tabular-nums">
                {swatchHex}
                {bodySpec ? ` · ${bodySpec.heightCm}cm · ${bodySpec.weightKg}kg` : ''}
              </span>
            </div>
          </div>

          {bodySpec && (
            <div className="stats-profile-specs">
              <span className="stats-spec-chip">{bodySpec.heightCm} cm</span>
              <span className="stats-spec-chip">{bodySpec.weightKg} kg</span>
              {bodySpec.chestCm ? (
                <span className="stats-spec-chip">
                  {tx(lang, `가슴 ${bodySpec.chestCm}`, `Chest ${bodySpec.chestCm}`)}
                </span>
              ) : null}
              {bodySpec.waistCm ? (
                <span className="stats-spec-chip">
                  {tx(lang, `허리 ${bodySpec.waistCm}`, `Waist ${bodySpec.waistCm}`)}
                </span>
              ) : null}
            </div>
          )}

          <div className="hig-stats-skin-actions">
            <button
              type="button"
              className="hig-secondary-btn"
              onClick={() => {
                if (onOpenProfile) onOpenProfile('skin');
                else onOpenSkinToneModal?.();
              }}
            >
              <Palette size={15} />
              <span>{tx(lang, '사진 · 피부톤', 'Photo & Skin')}</span>
            </button>
            <button
              type="button"
              className="hig-secondary-btn"
              onClick={() => {
                if (onOpenProfile) onOpenProfile('body');
                else onOpenSkinToneModal?.();
              }}
            >
              <SlidersHorizontal size={15} />
              <span>{tx(lang, '체형 설정', 'Body Profile')}</span>
            </button>
          </div>
        </div>

        {/* 3. Interactive Category & Season Donut + Bar Chart (Span 7) */}
        <InteractiveCompositionWidget
          garments={garments}
          lang={lang}
          bentoIndex={2}
        />

        {/* 4. Chromatic Color Palette Spectrum Bar (Span 5) */}
        <ColorSpectrumWidget
          garments={garments}
          lang={lang}
          bentoIndex={3}
        />

        {/* 5. Most Worn Signature Pieces Ranking (Span 6) */}
        <MostWornRankingCard
          garments={garments}
          lang={lang}
          onSelectGarment={handleGuardedSelectGarment}
          bentoIndex={4}
          utilizationLoading={utilizationLoading}
        />

        {/* 6. Unworn Sleeper Horizontal Gallery (Span 6) */}
        <UnwornSleeperCard
          garments={garments}
          sleepingGarments={analytics?.sleepingGarments || analytics?.sleepingItems || []}
          lang={lang}
          onSelectGarment={handlePremiumSleeperSelect}
          onStyleGarment={onStyleGarment}
          onOpenResaleKit={(g) => {
            if (onOpenResaleKit) onOpenResaleKit(g);
            else setResaleGarment(g);
          }}
          bentoIndex={5}
          utilizationLoading={utilizationLoading}
        />
      </div>

      <GapAffiliateSheet
        open={Boolean(gapSheetKey)}
        initialKey={gapSheetKey}
        recommendations={gapPool}
        garments={garments}
        skinProfile={skinProfile}
        bodySpec={bodySpec}
        savedGapKeys={savedGapKeys}
        queuedGapKeys={queuedGapKeys}
        savingGapKey={savingGapKey}
        saveError={gapSaveError}
        lang={lang}
        onClose={() => {
          gapSheetSessionRef.current += 1;
          gapSheetKeyRef.current = null;
          setGapSheetKey(null);
          setGapSaveError(null);
        }}
        onOpenOutfits={onOpenOutfits}
        onSaveAndTry={async (rec) => {
          const sheetSession = gapSheetSessionRef.current;
          const openedKey = gapSheetKeyRef.current;
          const epoch = accountEpochRef.current;
          const result = await handleSaveGapToWishlist(rec);
          if (
            shouldNavigateAfterGapSave({
              result,
              mounted: mountedRef.current,
              startEpoch: epoch,
              currentEpoch: accountEpochRef.current,
              openedKey,
              currentKey: gapSheetKeyRef.current,
              startSheetSession: sheetSession,
              currentSheetSession: gapSheetSessionRef.current,
            })
          ) {
            gapSheetSessionRef.current += 1;
            gapSheetKeyRef.current = null;
            setGapSheetKey(null);
            setGapSaveError(null);
            onOpenOutfits?.();
          }
        }}
      />

      <ResaleListingKitModal
        open={Boolean(resaleGarment)}
        onClose={() => setResaleGarment(null)}
        initialTab="resale"
        garment={resaleGarment}
        closetGarments={garments}
        onGarmentsUpdated={(updatedList) => {
          updatedList.forEach((item) => onGarmentUpdated?.(item));
        }}
        lang={lang}
        showToast={showToast}
      />
    </section>
  );
}

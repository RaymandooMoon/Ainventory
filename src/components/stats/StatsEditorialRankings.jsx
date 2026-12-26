import { useMemo } from 'react';
import { ArrowRight, Award, Clock, Layers, Tag } from 'lucide-react';
import { costPerWear } from '../../shared/costPerWear.js';
import { isActiveClosetGarment } from '../../shared/garmentStatus.js';
import {
  SLEEPER_UNWORN_THRESHOLD_DAYS,
  computeDaysUnworn,
  selectSleepingGarments,
} from '../../shared/wardrobeSleeperMetrics.js';
import { normalizeWardrobeCategoryKey } from '../../contracts/carbonDesignContract.ts';
import { hasUnresolvedWearCounts } from '../../services/demoCalendarStore.ts';
import { CATEGORIES, formatKRW } from '../../utils/api.ts';
import { localizeBrandName, localizeGarmentName, tx } from '../../utils/i18n.ts';
import { triggerHaptic } from '../../utils/nativeBridge.ts';
import GarmentObject25D from '../GarmentObject25D.jsx';

function formatGarmentCategoryTag(rawCategory, lang) {
  const normalized = String(rawCategory || '').trim().toLowerCase();
  if (!normalized) return tx(lang, '의류', 'Item');
  const direct = CATEGORIES.find((c) => c.key !== 'all' && c.key === normalized);
  if (direct) return tx(lang, direct.label, direct.labelEn);
  const fallbackKey = normalizeWardrobeCategoryKey(normalized);
  const fallback = CATEGORIES.find((c) => c.key === fallbackKey);
  return fallback ? tx(lang, fallback.label, fallback.labelEn) : String(rawCategory).toUpperCase();
}

function computeEffectiveCpw(item) {
  const wears = Number(item?.wear_count) || 0;
  if (wears <= 0) return null;
  const price = item?.price;
  if (price !== null && price !== undefined && price !== '') {
    return costPerWear(price, wears);
  }
  const rawCpw = Number(item?.cpw);
  return item?.cpw !== null && item?.cpw !== undefined && Number.isFinite(rawCpw) && rawCpw > 0
    ? Math.round(rawCpw)
    : null;
}

export function MostWornRankingCard({
  garments = [],
  lang = 'ko',
  onSelectGarment,
  bentoIndex = 4,
  utilizationLoading = false,
}) {
  const wearCountsUnresolved = Boolean(utilizationLoading) || hasUnresolvedWearCounts(garments);
  const { rankedWorn, maxWears, isLowData } = useMemo(() => {
    const withWears = garments
      .filter((g) => (Number(g.wear_count) || 0) > 0)
      .sort((a, b) => {
        const diff = (Number(b.wear_count) || 0) - (Number(a.wear_count) || 0);
        if (diff !== 0) return diff;
        const cpwA = computeEffectiveCpw(a);
        const cpwB = computeEffectiveCpw(b);
        if (cpwA === null && cpwB === null) return 0;
        if (cpwA === null) return 1;
        if (cpwB === null) return -1;
        return cpwA - cpwB;
      })
      .slice(0, 5);

    if (withWears.length > 0) {
      const peak = Math.max(1, Number(withWears[0].wear_count) || 1);
      return { rankedWorn: withWears, maxWears: peak, isLowData: false };
    }

    // Low-data preview fallback when garments exist but 0 wear logs so far
    return {
      rankedWorn: garments.slice(0, 3),
      maxWears: 1,
      isLowData: true,
    };
  }, [garments]);

  return (
    <article
      className="stats-bento-card stats-span-6"
      style={{ '--bento-idx': bentoIndex }}
    >
      <div className="stats-card-head">
        <div className="stats-title-stack">
          <span className="stats-eyebrow">
            {tx(lang, '베스트 활용 랭킹', 'SIGNATURE ROTATION RANKING')}
          </span>
          <h2 className="stats-card-title">
            {tx(lang, '베스트 활용 아이템', 'Most Worn Pieces')}
          </h2>
        </div>

        <span className="stats-glass-pill">
          <Award size={13} />
          <span>
            {wearCountsUnresolved
              ? tx(lang, '착용 기록 확인 전', 'WEAR LOGS NOT CHECKED')
              : !isLowData
                ? tx(lang, `TOP ${rankedWorn.length}`, `TOP ${rankedWorn.length}`)
                : tx(lang, '첫 착용 대기', 'FIRST WEAR QUEUE')}
          </span>
        </span>
      </div>

      {wearCountsUnresolved ? (
        <div className="stats-zero-guide" data-stats-most-worn-unresolved="true">
          <strong className="stats-zero-title">–</strong>
          <p className="stats-zero-desc">
            {tx(
              lang,
              '착용 기록 확인 전이에요. 코디 목록을 불러온 뒤 순위와 착용 단가를 확인할 수 있어요.',
              'Wear logs not checked yet. Rankings and cost per wear unlock once outfits load.'
            )}
          </p>
        </div>
      ) : garments.length === 0 ? (
        <div className="stats-zero-guide">
          <strong className="stats-zero-title">
            {tx(lang, '시그니처 아이템 랭킹 가이드', 'Signature Rotation Guide')}
          </strong>
          <p className="stats-zero-desc">
            {tx(
              lang,
              '의류를 등록하고 캘린더에 데일리 착장을 기록하면 착용 횟수와 1회당 착용 단가(CPW) 효율 순위가 실시간으로 집계됩니다.',
              'Register garments and log daily outfits in Calendar to rank your highest-velocity pieces and real-time CPW efficiency.'
            )}
          </p>
        </div>
      ) : (
        <div className="stats-rank-list">
          {isLowData && (
            <div className="stats-zero-guide" style={{ padding: '12px 14px' }}>
              <p className="stats-zero-desc">
                {tx(
                  lang,
                  '아직 착용 기록이 없습니다. 아래 보유 아이템을 캘린더에 등록해 옷장 활용률을 확인해 보세요.',
                  'No wear logs recorded yet. Assign any piece below on the Calendar to start tracking wear velocity.'
                )}
              </p>
            </div>
          )}

          {rankedWorn.map((item, idx) => {
            const wears = Number(item.wear_count) || 0;
            const ratioPct = isLowData ? 14 : Math.max(8, Math.round((wears / maxWears) * 100));
            const cpw = computeEffectiveCpw(item);
            const displayName = localizeGarmentName(item.name, lang);
            const displayBrand = localizeBrandName(item.brand, lang);

            return (
              <button
                key={item.id}
                type="button"
                className="stats-rank-row"
                onClick={() => {
                  triggerHaptic('selection');
                  onSelectGarment?.(item);
                }}
              >
                <span className="stats-rank-idx">
                  {String(idx + 1).padStart(2, '0')}
                </span>

                <div className="stats-rank-thumb">
                  <GarmentObject25D item={item} alt={displayName} padding="11%" />
                </div>

                <div className="stats-rank-info">
                  <div className="stats-rank-name-line">
                    <span className="stats-rank-name">{displayName}</span>
                    {displayBrand && (
                      <span className="stats-rank-brand">· {displayBrand}</span>
                    )}
                  </div>
                  <div className="stats-rank-progress-track">
                    <div
                      className="stats-rank-progress-fill"
                      style={{ width: `${ratioPct}%` }}
                    />
                  </div>
                </div>

                <div className="stats-rank-metrics">
                  <strong className="stats-rank-primary-val">
                    {tx(lang, `${wears}회`, `${wears} wears`)}
                  </strong>
                  <span className="stats-rank-sub-val">
                    {cpw !== null
                      ? tx(lang, `1회당 ${formatKRW(cpw)}`, `${formatKRW(cpw)} per wear`)
                      : '—'}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </article>
  );
}

function estimateDaysUnworn(item) {
  const computed = computeDaysUnworn(item);
  if (computed !== null) return computed;
  if (Number.isFinite(Number(item?.daysUnworn)) && Number(item.daysUnworn) >= 0) {
    return Math.round(Number(item.daysUnworn));
  }
  return null;
}

export function UnwornSleeperCard({
  garments = [],
  sleepingGarments = [],
  lang = 'ko',
  onSelectGarment,
  onStyleGarment,
  onOpenResaleKit,
  bentoIndex = 5,
  utilizationLoading = false,
}) {
  const wearCountsUnresolved = Boolean(utilizationLoading) || hasUnresolvedWearCounts(garments);
  const { sleepers, showsLongUnworn, strictlyUnwornCount, estimatedRecoveryKrw } = useMemo(() => {
    const garmentById = new Map(garments.map((g) => [Number(g.id), g]));
    // 45일 이상 입지 않은 활성 의류만 목록에 남깁니다.
    const serverMerged = (Array.isArray(sleepingGarments) ? sleepingGarments : [])
      .map((s) => {
        const full = garmentById.get(Number(s.id));
        const mergedItem = full ? { ...s, ...full } : s;
        const days = estimateDaysUnworn(mergedItem);
        return days !== null ? { ...mergedItem, daysUnworn: days } : mergedItem;
      })
      .filter(
        (item) =>
          item &&
          isActiveClosetGarment(item) &&
          Number.isFinite(Number(item.daysUnworn)) &&
          Number(item.daysUnworn) >= SLEEPER_UNWORN_THRESHOLD_DAYS
      );

    const strictlyUnworn = garments.filter(
      (g) => isActiveClosetGarment(g) && (Number(g.wear_count) || 0) === 0
    );
    // 서버 목록이 비어 있어도 45일 이상 미착용 조건을 동일하게 적용합니다.
    const localFallback = selectSleepingGarments(garments, { limit: 8 });

    const longUnworn = serverMerged.length > 0 ? serverMerged : localFallback;
    // 45일이 지난 옷이 없으면 아직 한 번도 입지 않은 옷을 대신 보여 줍니다.
    const merged = longUnworn.length > 0 ? longUnworn : strictlyUnworn;
    const topSleepers = merged.slice(0, 8);
    const totalPrice = topSleepers.reduce((sum, g) => sum + Math.max(0, Number(g.price) || 0), 0);

    return {
      sleepers: topSleepers,
      showsLongUnworn: longUnworn.length > 0,
      strictlyUnwornCount: strictlyUnworn.length,
      estimatedRecoveryKrw: Math.round((totalPrice * 0.55) / 1000) * 1000,
    };
  }, [garments, sleepingGarments]);

  return (
    <article
      className="stats-bento-card stats-span-6"
      data-stats-sleeper-gallery="true"
      style={{ '--bento-idx': bentoIndex }}
    >
      <div className="stats-card-head">
        <div className="stats-title-stack">
          <span className="stats-eyebrow">
            {tx(lang, '미착용 · 저빈도 큐레이션', 'DORMANT ARCHIVE RADAR')}
          </span>
          <h2 className="stats-card-title">
            {tx(lang, '잠자는 옷 깨우기', 'Wake Up Unworn Pieces')}
          </h2>
        </div>

        <span className="stats-glass-pill">
          <Clock size={13} />
          <span>
            {wearCountsUnresolved
              ? tx(lang, '착용 기록 확인 전', 'WEAR LOGS NOT CHECKED')
              : garments.length === 0
                ? tx(lang, '스캔 대기', 'STANDBY')
                : showsLongUnworn
                  ? tx(lang, `45일+ · 상위 ${sleepers.length}벌`, `45d+ · Top ${sleepers.length}`)
                  : strictlyUnwornCount > 0
                    ? tx(lang, `미착용 ${strictlyUnwornCount}벌`, `${strictlyUnwornCount} UNWORN`)
                    : tx(lang, '순환 양호', 'ACTIVE')}
          </span>
        </span>
      </div>

      {wearCountsUnresolved ? (
        <div className="stats-zero-guide" data-stats-sleepers-unresolved="true">
          <strong className="stats-zero-title">–</strong>
          <p className="stats-zero-desc">
            {tx(
              lang,
              '착용 기록 확인 전이에요. 코디 목록을 불러온 뒤 미착용 의류를 확인할 수 있어요.',
              'Wear logs not checked yet. Unworn items unlock once outfits load.'
            )}
          </p>
        </div>
      ) : garments.length === 0 ? (
        <div className="stats-zero-guide">
          <strong className="stats-zero-title">
            {tx(lang, '잠자는 옷 레이더 가이드', 'Sleeper Piece Radar')}
          </strong>
          <p className="stats-zero-desc">
            {tx(
              lang,
              '구매 후 오랫동안 입지 않은 아이템이나 착용 빈도가 낮은 의류를 자동 감지하여 오늘의 코디나 중고 정리로 바로 연결해 드려요.',
              'Automatically surfaces unworn or low-rotation pieces so you can style them today or prepare a resale listing.'
            )}
          </p>
        </div>
      ) : sleepers.length === 0 ? (
        <div className="stats-zero-guide">
          <strong className="stats-zero-title">
            {tx(lang, '잠자는 아이템 제로 달성', '100% Active Wardrobe Rotation')}
          </strong>
          <p className="stats-zero-desc">
            {tx(
              lang,
              '보유 중인 모든 의류가 고르게 착용되고 있어요. 이상적인 캡슐 옷장 밸런스입니다.',
              'Every garment in your closet is getting steady rotation.'
            )}
          </p>
        </div>
      ) : (
        <>
          <div className="stats-sleeper-rail" role="list" aria-label={tx(lang, '잠자는 옷 목록', 'Unworn pieces')}>
            {sleepers.map((item) => {
              const wears = Number(item.wear_count) || 0;
              const price = Number(item.price) || 0;
              const days = estimateDaysUnworn(item);
              const displayName = localizeGarmentName(item.name, lang);
              const catTag = formatGarmentCategoryTag(item.category, lang);

              return (
                <div
                  key={item.id}
                  role="listitem"
                  className="stats-sleeper-gallery-card"
                  data-sleeper-card={item.id}
                >
                  <div className="stats-sleeper-card-head">
                    <span className="stats-sleeper-cat">{catTag}</span>
                    <span className="stats-sleeper-days-pill">
                      {days
                        ? tx(lang, `${days}일 미착용`, `${days}d unworn`)
                        : wears === 0
                          ? tx(lang, '미착용', 'Unworn')
                          : tx(lang, `${wears}회 착용`, `${wears} wears`)}
                    </span>
                  </div>

                  <button
                    type="button"
                    className="stats-sleeper-media-btn"
                    onClick={() => {
                      triggerHaptic('selection');
                      onSelectGarment?.(item);
                    }}
                  >
                    <GarmentObject25D item={item} alt={displayName} padding="10%" />
                  </button>

                  <div className="stats-sleeper-info">
                    <span className="stats-sleeper-name">{displayName}</span>
                    <span className="stats-sleeper-meta">
                      {tx(lang, `착용 ${wears}회`, `${wears} wears`)}
                      {price > 0 ? ` · ${formatKRW(price)}` : ''}
                    </span>
                  </div>

                  <div className="stats-sleeper-actions">
                    <button
                      type="button"
                      className="stats-sleeper-btn-primary"
                      data-sleeper-style-btn={item.id}
                      onClick={() => {
                        triggerHaptic('selection');
                        if (onStyleGarment) onStyleGarment(item);
                        else onSelectGarment?.(item);
                      }}
                    >
                      <Layers size={13} aria-hidden="true" />
                      <span>{tx(lang, '오늘 코디하기', 'Style Today')}</span>
                    </button>
                    <button
                      type="button"
                      className="stats-sleeper-btn-secondary"
                      data-sleeper-resale-btn={item.id}
                      onClick={() => {
                        triggerHaptic('selection');
                        if (onOpenResaleKit) onOpenResaleKit(item);
                        else onSelectGarment?.(item);
                      }}
                    >
                      <Tag size={13} aria-hidden="true" />
                      <span>{tx(lang, '중고 판매 글', 'Resale Listing')}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {estimatedRecoveryKrw > 0 && (
            <div className="stats-recovery-banner" data-stats-recovery-banner="true">
              <div className="stats-recovery-left">
                <span className="stats-recovery-label">
                  {tx(lang, '방치 의류 회수 예상액', 'Estimated Resale Value')}
                </span>
                <strong className="stats-recovery-val">
                  {formatKRW(estimatedRecoveryKrw)}
                </strong>
              </div>
              <button
                type="button"
                className="stats-recovery-cta"
                onClick={() => {
                  triggerHaptic('selection');
                  const first = sleepers[0];
                  if (first) {
                    if (onOpenResaleKit) onOpenResaleKit(first);
                    else onSelectGarment?.(first);
                  }
                }}
              >
                <span>{tx(lang, '정리 살펴보기', 'Review')}</span>
                <ArrowRight size={13} aria-hidden="true" />
              </button>
            </div>
          )}
        </>
      )}
    </article>
  );
}

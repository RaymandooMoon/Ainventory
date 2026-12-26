import { useMemo, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { hasUnresolvedWearCounts } from '../../services/demoCalendarStore.ts';
import { formatKRW } from '../../utils/api.ts';
import { tx } from '../../utils/i18n.ts';
import { triggerHaptic } from '../../utils/nativeBridge.ts';
import { aggregateColorSpectrumSwatches } from '../../utils/statsColorSpectrum.ts';
import {
  SEASON_DEFS,
  countWardrobeByCategory,
  countWardrobeBySeason,
} from '../../utils/wardrobeComposition.ts';
import { computeWardrobeUtilization } from '../../utils/wardrobeUtilization.ts';

const TONE_VARS = [
  'var(--stats-tone-0)',
  'var(--stats-tone-1)',
  'var(--stats-tone-2)',
  'var(--stats-tone-3)',
  'var(--stats-tone-4)',
];

const CATEGORY_DEFS = [
  { key: 'top', ko: '상의', en: 'Tops', guidePct: 34 },
  { key: 'bottom', ko: '하의', en: 'Bottoms', guidePct: 24 },
  { key: 'outer', ko: '아우터', en: 'Outerwear', guidePct: 20 },
  { key: 'shoes', ko: '슈즈', en: 'Shoes', guidePct: 12 },
  { key: 'accessory', ko: '액세서리·주얼리', en: 'Accessories & jewelry', guidePct: 10 },
];

export function WardrobeHeroSummaryCard({
  garments = [],
  activeOutfitCount = 0,
  wearLogCount = 0,
  lang = 'ko',
  bentoIndex = 0,
  utilizationLoading = false,
}) {
  const wearCountsUnresolved = Boolean(utilizationLoading) || hasUnresolvedWearCounts(garments);
  const metrics = useMemo(() => {
    const {
      totalCount: totalItems,
      wornCount: wornItems,
      utilizationPct,
    } = computeWardrobeUtilization(garments);
    const totalWears = garments.reduce((acc, g) => acc + (Number(g?.wear_count) || 0), 0);

    const pricedWithWears = garments.filter(
      (g) => (Number(g.price) || 0) > 0 && (Number(g.wear_count) || 0) > 0
    );
    const avgCpw =
      pricedWithWears.length > 0
        ? Math.round(
            pricedWithWears.reduce(
              (sum, g) => sum + Number(g.price) / Math.max(1, Number(g.wear_count)),
              0
            ) / pricedWithWears.length
          )
        : 0;

    const avgWearPerItem = totalItems > 0 ? (totalWears / totalItems).toFixed(1) : '0.0';

    return {
      totalItems,
      wornItems,
      totalWears,
      utilizationPct,
      avgCpw,
      pricedWornCount: pricedWithWears.length,
      avgWearPerItem,
    };
  }, [garments]);

  const radius = 64;
  const circumference = 2 * Math.PI * radius;
  const clampedRatio = Math.max(0, Math.min(1, metrics.utilizationPct / 100));
  const strokeDashoffset = circumference * (1 - clampedRatio);

  const statusBadge = wearCountsUnresolved
    ? tx(lang, '착용 기록 확인 전', 'WEAR LOGS NOT CHECKED')
    : metrics.totalItems === 0
      ? tx(lang, '첫 아이템 등록 대기', 'AWAITING FIRST PIECE')
      : metrics.utilizationPct >= 70
        ? tx(lang, '우수 캡슐 순환율', 'HIGH ROTATION')
        : metrics.utilizationPct >= 35
          ? tx(lang, '안정적 옷장 순환', 'BALANCED ROTATION')
          : tx(lang, '활용 잠재력 높음', 'READY TO ACTIVATE');

  return (
    <article
      className="stats-bento-card stats-span-7"
      style={{ '--bento-idx': bentoIndex }}
      aria-busy={wearCountsUnresolved || undefined}
    >
      <div className="stats-card-head">
        <div className="stats-title-stack">
          <span className="stats-eyebrow">
            {tx(lang, '옷장 핵심 요약 인포그래픽', 'WARDROBE VITALITY OVERVIEW')}
          </span>
          <h2 className="stats-card-title">
            {tx(lang, '캡슐 아카이브 활용률', 'Archive Utilization & Velocity')}
          </h2>
        </div>
        <span className="stats-glass-pill">
          <Sparkles size={12} />
          <span>{statusBadge}</span>
        </span>
      </div>

      <div className="stats-hero-body">
        <div
          className="stats-gauge-wrap"
          role="img"
          aria-label={
            wearCountsUnresolved
              ? tx(lang, '옷장 활용률 확인 전', 'Wardrobe utilization not checked yet')
              : tx(
                  lang,
                  `옷장 활용률 ${metrics.utilizationPct}%`,
                  `Wardrobe utilization ${metrics.utilizationPct}%`
                )
          }
        >
          <svg className="stats-gauge-svg" viewBox="0 0 164 164">
            {/* Subtle outer dial ticks */}
            {Array.from({ length: 24 }).map((_, idx) => {
              const angle = (idx / 24) * Math.PI * 2;
              const x1 = 82 + Math.cos(angle) * 76;
              const y1 = 82 + Math.sin(angle) * 76;
              const x2 = 82 + Math.cos(angle) * 79;
              const y2 = 82 + Math.sin(angle) * 79;
              return (
                <line
                  key={idx}
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke="var(--card-border)"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
              );
            })}

            <circle className="stats-gauge-track" cx="82" cy="82" r={radius} />

            {!wearCountsUnresolved && metrics.utilizationPct > 0 ? (
              <circle
                className="stats-gauge-arc"
                cx="82"
                cy="82"
                r={radius}
                strokeDasharray={circumference}
                strokeDashoffset={strokeDashoffset}
              />
            ) : (
              <circle
                cx="82"
                cy="82"
                r={radius}
                fill="none"
                stroke="var(--ink-muted)"
                strokeWidth="3"
                strokeDasharray="4 7"
                opacity="0.45"
              />
            )}
          </svg>

          <div className="stats-gauge-center">
            <strong className="stats-gauge-pct">
              {wearCountsUnresolved ? '–' : `${metrics.utilizationPct}%`}
            </strong>
            <span className="stats-gauge-caption">
              {tx(lang, '옷장 활용률', 'UTILIZATION')}
            </span>
          </div>
        </div>

        <div className="stats-hero-kpi-grid">
          <div className="stats-kpi-tile">
            <span className="stats-kpi-label">
              {tx(lang, '총 보유 아이템', 'Total Pieces')}
            </span>
            <strong className="stats-kpi-value">{metrics.totalItems}</strong>
            <span className="stats-kpi-note">
              {wearCountsUnresolved
                ? tx(lang, '착용 기록 확인 전', 'Wear logs not checked yet')
                : tx(
                    lang,
                    `${metrics.wornItems}벌 착용`,
                    `${metrics.wornItems} pieces worn`
                  )}
            </span>
          </div>

          <div className="stats-kpi-tile">
            <span className="stats-kpi-label">
              {tx(lang, '활성 코디 수', 'Active Outfits')}
            </span>
            <strong className="stats-kpi-value">{activeOutfitCount}</strong>
            <span className="stats-kpi-note">
              {tx(
                lang,
                `캘린더 ${wearLogCount}건 기록`,
                `${wearLogCount} calendar logs`
              )}
            </span>
          </div>

          <div className="stats-kpi-tile">
            <span className="stats-kpi-label">
              {tx(lang, '누적 착용 횟수', 'Total Wears')}
            </span>
            <strong className="stats-kpi-value">
              {wearCountsUnresolved ? '–' : metrics.totalWears}
            </strong>
            <span className="stats-kpi-note">
              {wearCountsUnresolved
                ? tx(lang, '착용 기록 확인 전', 'Wear logs not checked yet')
                : tx(
                    lang,
                    `아이템당 평균 ${metrics.avgWearPerItem}회`,
                    `Avg ${metrics.avgWearPerItem} / piece`
                  )}
            </span>
          </div>

          <div className="stats-kpi-tile">
            <span className="stats-kpi-label">
              {tx(lang, '평균 착용 단가', 'Avg. Cost / Wear')}
            </span>
            <strong className="stats-kpi-value">
              {wearCountsUnresolved
                ? '–'
                : metrics.avgCpw > 0
                  ? formatKRW(metrics.avgCpw)
                  : '—'}
            </strong>
            <span className="stats-kpi-note">
              {wearCountsUnresolved
                ? tx(lang, '착용 기록 확인 전', 'Wear logs not checked yet')
                : metrics.avgCpw > 0
                  ? tx(
                      lang,
                      `가격과 착용 기록이 있는 ${metrics.pricedWornCount}벌의 평균`,
                      metrics.pricedWornCount === 1
                        ? 'Average of 1 priced, worn piece'
                        : `Average of ${metrics.pricedWornCount} priced, worn pieces`
                    )
                  : tx(lang, '착용 기록 시 자동 산출', 'Unlocks on wear log')}
            </span>
          </div>
        </div>
      </div>
    </article>
  );
}

export function InteractiveCompositionWidget({
  garments = [],
  lang = 'ko',
  bentoIndex = 2,
}) {
  const [dimension, setDimension] = useState('category');
  const [hoveredKey, setHoveredKey] = useState(null);

  const seasonSummary = useMemo(() => countWardrobeBySeason(garments), [garments]);

  const series = useMemo(() => {
    if (dimension === 'category') {
      const { counts, shares } = countWardrobeByCategory(garments);
      return CATEGORY_DEFS.map((def, idx) => ({
        key: def.key,
        label: tx(lang, def.ko, def.en),
        count: counts[def.key] || 0,
        pct: shares[def.key] || 0,
        guidePct: def.guidePct,
        tone: TONE_VARS[idx % TONE_VARS.length],
      }));
    }

    return SEASON_DEFS.map((def, idx) => ({
      key: def.key,
      label: tx(lang, def.ko, def.en),
      count: seasonSummary.counts[def.key] || 0,
      pct: seasonSummary.shares[def.key] || 0,
      guidePct: def.guidePct,
      tone: TONE_VARS[idx % TONE_VARS.length],
    }));
  }, [dimension, garments, lang, seasonSummary]);

  const totalUnits = useMemo(
    () => series.reduce((sum, item) => sum + item.count, 0),
    [series]
  );

  const radius = 66;
  const circumference = 2 * Math.PI * radius;

  const arcs = useMemo(() => {
    if (totalUnits === 0) return [];
    const nonZero = series.filter((s) => s.count > 0);
    const gapPx = nonZero.length > 1 ? 3 : 0;

    return nonZero.reduce(
      (acc, seg) => {
        const rawLen = (seg.count / totalUnits) * circumference;
        const drawLen = Math.max(2, rawLen - gapPx);
        acc.list.push({
          ...seg,
          dashArray: `${drawLen} ${circumference}`,
          dashOffset: -acc.offset,
        });
        acc.offset += rawLen;
        return acc;
      },
      { list: [], offset: 0 }
    ).list;
  }, [circumference, series, totalUnits]);

  const activeSegment = useMemo(
    () => series.find((s) => s.key === hoveredKey) || null,
    [hoveredKey, series]
  );

  return (
    <article
      className="stats-bento-card stats-span-7"
      style={{ '--bento-idx': bentoIndex }}
    >
      <div className="stats-card-head">
        <div className="stats-title-stack">
          <span className="stats-eyebrow">
            {tx(lang, '구조 및 시즌 밸런스 분석', 'COMPOSITION & SEASONALITY')}
          </span>
          <h2 className="stats-card-title">
            {dimension === 'category'
              ? tx(lang, '카테고리 포트폴리오 분포', 'Category Portfolio Share')
              : tx(lang, '사계절 커버리지 밸런스', 'Four-Season Coverage')}
          </h2>
        </div>

        <div
          className="stats-seg-track"
          role="tablist"
          aria-label={tx(lang, '분포 기준 전환', 'Composition Dimension')}
          style={{ '--seg-idx': dimension === 'category' ? 0 : 1 }}
        >
          <span className="stats-seg-thumb" aria-hidden="true" />
          <button
            type="button"
            role="tab"
            aria-selected={dimension === 'category'}
            className={`stats-seg-btn ${dimension === 'category' ? 'is-active' : ''}`}
            onClick={() => {
              triggerHaptic('selection');
              setHoveredKey(null);
              setDimension('category');
            }}
          >
            {tx(lang, '카테고리', 'Category')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={dimension === 'season'}
            className={`stats-seg-btn ${dimension === 'season' ? 'is-active' : ''}`}
            onClick={() => {
              triggerHaptic('selection');
              setHoveredKey(null);
              setDimension('season');
            }}
          >
            {tx(lang, '계절 분포', 'Season')}
          </button>
        </div>
      </div>

      <div className="stats-comp-layout">
        <div className="stats-donut-stage">
          <svg
            className="stats-donut-svg"
            viewBox="0 0 184 184"
            aria-label={tx(lang, '분포 도넛 차트', 'Composition Donut Chart')}
          >
            <circle
              cx="92"
              cy="92"
              r={radius}
              fill="none"
              stroke="var(--bg-tertiary)"
              strokeWidth="17"
            />
            {arcs.length > 0 ? (
              arcs.map((arc) => {
                const isHovered = hoveredKey === arc.key;
                const isDimmed = hoveredKey !== null && !isHovered;
                return (
                  <circle
                    key={arc.key}
                    cx="92"
                    cy="92"
                    r={radius}
                    className={`stats-donut-slice ${isDimmed ? 'is-dimmed' : ''}`}
                    stroke={arc.tone}
                    strokeWidth={isHovered ? 23 : 17}
                    strokeDasharray={arc.dashArray}
                    strokeDashoffset={arc.dashOffset}
                    onMouseEnter={() => setHoveredKey(arc.key)}
                    onMouseLeave={() => setHoveredKey(null)}
                    onClick={() => {
                      triggerHaptic('selection');
                      setHoveredKey((prev) => (prev === arc.key ? null : arc.key));
                    }}
                  />
                );
              })
            ) : (
              <circle
                cx="92"
                cy="92"
                r={radius}
                fill="none"
                stroke="var(--ink-muted)"
                strokeWidth="4"
                strokeDasharray="5 8"
                opacity="0.45"
              />
            )}
          </svg>

          <div className="stats-donut-center">
            <span className="stats-donut-center-lbl">
              {activeSegment
                ? activeSegment.label
                : dimension === 'category'
                  ? tx(lang, '전체 구성', 'ALL PIECES')
                  : tx(lang, '시즌 지수', 'SEASON INDEX')}
            </span>
            <strong className="stats-donut-center-val">
              {activeSegment ? activeSegment.count : garments.length}
            </strong>
            <span className="stats-donut-center-pct">
              {activeSegment
                ? `${activeSegment.pct}%`
                : totalUnits > 0
                  ? '100%'
                  : tx(lang, '가이드 모드', 'GUIDE')}
            </span>
          </div>
        </div>

        <div className="stats-comp-bars">
          {series.map((row) => {
            const isHovered = hoveredKey === row.key;
            const barPct =
              totalUnits > 0 ? Math.max(row.count > 0 ? 6 : 0, row.pct) : row.guidePct;
            return (
              <button
                key={row.key}
                type="button"
                className={`stats-comp-row ${isHovered ? 'is-hovered' : ''}`}
                // Override narrow mobile grid track so longer category labels wrap cleanly at 360px.
                style={{ gridTemplateColumns: '10px 92px minmax(0, 1fr) 68px' }}
                onMouseEnter={() => setHoveredKey(row.key)}
                onMouseLeave={() => setHoveredKey(null)}
                onFocus={() => setHoveredKey(row.key)}
                onBlur={() => setHoveredKey(null)}
                onClick={() => {
                  triggerHaptic('selection');
                  setHoveredKey((prev) => (prev === row.key ? null : row.key));
                }}
              >
                <span
                  className="stats-comp-swatch"
                  style={{ background: row.tone }}
                  aria-hidden="true"
                />
                <span
                  className="stats-comp-name"
                  style={{
                    minWidth: 0,
                    whiteSpace: 'normal',
                    overflow: 'visible',
                    textOverflow: 'clip',
                    overflowWrap: 'break-word',
                    lineHeight: 1.25,
                  }}
                >
                  {row.label}
                </span>
                <div className="stats-comp-track">
                  <div
                    className="stats-comp-fill"
                    style={{
                      width: `${barPct}%`,
                      background: row.tone,
                      opacity: totalUnits > 0 ? 1 : 0.35,
                    }}
                  />
                </div>
                <span className="stats-comp-metric">
                  {totalUnits > 0
                    ? `${row.count} · ${row.pct}%`
                    : tx(lang, `권장 ${row.guidePct}%`, `Rec ${row.guidePct}%`)}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {dimension === 'category' ? (
        <p className="stats-kpi-note" style={{ lineHeight: 1.45 }}>
          {tx(
            lang,
            '원피스는 상의에, 양말·속옷·장갑처럼 따로 없는 분류는 액세서리에 함께 세요.',
            'Dresses count as tops. Socks, underwear, gloves and anything without its own group count as accessories.'
          )}
        </p>
      ) : (
        <p className="stats-kpi-note" style={{ lineHeight: 1.45 }}>
          {tx(
            lang,
            `한 벌이 여러 계절에 들어갈 수 있어요. 비율은 계절 표시 ${seasonSummary.mentions}개 기준이에요.${
              seasonSummary.unknown > 0 ? ` 계절이 없는 옷 ${seasonSummary.unknown}벌은 뺐어요.` : ''
            }`,
            `One piece can count for several seasons. Shares are based on ${seasonSummary.mentions} season ${
              seasonSummary.mentions === 1 ? 'tag' : 'tags'
            }.${
              seasonSummary.unknown > 0
                ? seasonSummary.unknown === 1
                  ? ' 1 piece without a season is left out.'
                  : ` ${seasonSummary.unknown} pieces without a season are left out.`
                : ''
            }`
          )}
        </p>
      )}
    </article>
  );
}

export function ColorSpectrumWidget({
  garments = [],
  lang = 'ko',
  bentoIndex = 3,
}) {
  const [activeSwatchKey, setActiveSwatchKey] = useState(null);

  // 같은 색상 이름은 하나로 묶고 가장 많이 쓰인 색조를 대표로 표시합니다.
  const swatches = useMemo(
    () => aggregateColorSpectrumSwatches(garments, lang, 8),
    [garments, lang]
  );

  const activeSwatch = useMemo(
    () => swatches.find((s) => s.key === activeSwatchKey) || swatches[0] || null,
    [activeSwatchKey, swatches]
  );

  const auraGradient = useMemo(() => {
    if (swatches.length === 0) {
      return 'linear-gradient(90deg, var(--stats-tone-4), var(--stats-tone-2), var(--stats-tone-0))';
    }
    if (swatches.length === 1) {
      return swatches[0].hex;
    }
    const stops = swatches.map((s, idx) => {
      const pos = Math.round((idx / (swatches.length - 1)) * 100);
      return `${s.hex} ${pos}%`;
    });
    return `linear-gradient(90deg, ${stops.join(', ')})`;
  }, [swatches]);

  return (
    <article
      className="stats-bento-card stats-span-5"
      style={{ '--bento-idx': bentoIndex }}
    >
      <div className="stats-card-head">
        <div className="stats-title-stack">
          <span className="stats-eyebrow">
            {tx(lang, '컬러 팔레트 스펙트럼', 'CHROMATIC SPECTRUM')}
          </span>
          <h2 className="stats-card-title">
            {tx(lang, '보유 의류 색채 분포', 'Wardrobe Color Signature')}
          </h2>
        </div>

        {activeSwatch ? (
          <span className="stats-glass-pill">
            <span
              className="stats-swatch-dot"
              style={{ width: 10, height: 10, background: activeSwatch.hex }}
              aria-hidden="true"
            />
            <span>
              {activeSwatch.name} · {activeSwatch.pct}%
            </span>
          </span>
        ) : (
          <span className="stats-glass-pill">
            {tx(lang, '스펙트럼 가이드', 'CAPSULE GUIDE')}
          </span>
        )}
      </div>

      {swatches.length > 0 ? (
        <div className="stats-spectrum-shell">
          <div
            className="stats-spectrum-bar"
            role="group"
            aria-label={tx(lang, '의류 색상 비율 스펙트럼 바', 'Garment Color Spectrum Bar')}
          >
            {swatches.map((sw) => {
              const isSelected = activeSwatchKey === sw.key;
              const isDimmed = activeSwatchKey !== null && !isSelected;
              return (
                <button
                  key={sw.key}
                  type="button"
                  className={`stats-spectrum-seg ${isSelected ? 'is-active' : ''} ${isDimmed ? 'is-dimmed' : ''}`}
                  style={{
                    flexGrow: Math.max(1, sw.count),
                    background: sw.hex,
                  }}
                  aria-label={`${sw.name} (${sw.count}, ${sw.pct}%)`}
                  title={`${sw.name} · ${sw.pct}%`}
                  onMouseEnter={() => setActiveSwatchKey(sw.key)}
                  onMouseLeave={() => setActiveSwatchKey(null)}
                  onClick={() => {
                    triggerHaptic('selection');
                    setActiveSwatchKey((prev) => (prev === sw.key ? null : sw.key));
                  }}
                />
              );
            })}
          </div>

          <div
            className="stats-spectrum-aura"
            style={{ background: auraGradient }}
            aria-hidden="true"
          />

          <div className="stats-swatch-grid">
            {swatches.slice(0, 6).map((sw) => {
              const isSelected = activeSwatchKey === sw.key;
              return (
                <button
                  key={sw.key}
                  type="button"
                  className={`stats-swatch-chip ${isSelected ? 'is-active' : ''}`}
                  onMouseEnter={() => setActiveSwatchKey(sw.key)}
                  onMouseLeave={() => setActiveSwatchKey(null)}
                  onClick={() => {
                    triggerHaptic('selection');
                    setActiveSwatchKey((prev) => (prev === sw.key ? null : sw.key));
                  }}
                >
                  <span className="stats-swatch-left">
                    <span
                      className="stats-swatch-dot"
                      style={{ background: sw.hex }}
                      aria-hidden="true"
                    />
                    <span className="stats-swatch-name">{sw.name}</span>
                  </span>
                  <span className="stats-swatch-pct">
                    {sw.count} · {sw.pct}%
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="stats-zero-guide">
          <div
            className="stats-spectrum-aura"
            style={{ background: auraGradient, marginBottom: 6 }}
            aria-hidden="true"
          />
          <strong className="stats-zero-title">
            {tx(lang, '나만의 컬러 스펙트럼 프리뷰', 'Chromatic Capsule Preview')}
          </strong>
          <p className="stats-zero-desc">
            {tx(
              lang,
              '옷장에 의류를 등록하면 대표 색상 칩과 톤온톤 그라데이션 밸런스가 자동으로 시각화됩니다.',
              'Add garments to your closet to automatically map your dominant color chips and tonal gradient balance.'
            )}
          </p>
        </div>
      )}
    </article>
  );
}

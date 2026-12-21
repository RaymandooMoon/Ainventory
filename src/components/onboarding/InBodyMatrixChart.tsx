import {
  INBODY_MATRIX_CELLS,
  classifyInBodyType,
} from '../../shared/inbodyBodyType.js';
import { tx } from '../../utils/i18n.ts';
import { triggerHaptic } from '../../utils/nativeBridge.ts';

interface InBodyMatrixChartProps {
  gender: 'male' | 'female';
  heightCm: number;
  weightKg: number;
  bodyFatPct: number;
  ageGroup?: string;
  lang?: string;
  onSelectCell: (cellId: string) => void;
}

/**
 * Interactive Apple HIG Monochrome InBody Body Type 2D Matrix (`BMI × 체지방률(%)`).
 * Faithfully matches the clinical InBody chart layout with live crosshair tracking
 * and 1-tap zone selection so users can fine-tune body composition intuitively.
 */
export default function InBodyMatrixChart({
  gender,
  heightCm,
  weightKg,
  bodyFatPct,
  ageGroup = '30s',
  lang = 'ko',
  onSelectCell,
}: InBodyMatrixChartProps) {
  const result = classifyInBodyType({
    gender,
    heightCm,
    weightKg,
    bodyFatPct,
    ageGroup,
  });

  const isEn = lang === 'en';
  const lowTick = result.thresholds.lowBf.toFixed(1);
  const highTick = result.thresholds.highBf.toFixed(1);

  return (
    <div className="ob-inbody-card" data-inbody-type={result.key}>
      <div className="ob-inbody-head">
        <div className="ob-inbody-title-group">
          <span className="ob-inbody-kicker">
            {tx(lang, '인바디 체형 매트릭스', 'INBODY BODY TYPE')}
          </span>
          <span className="ob-inbody-active-pill" data-inbody-active-label="true">
            {isEn ? result.labelEn : result.labelKo}
          </span>
        </div>
        <div className="ob-inbody-readout">
          <span>BMI {result.bmi.toFixed(1)}</span>
          <span aria-hidden="true">·</span>
          <span>
            {tx(lang, '체지방', 'BF')} {result.bodyFatPct.toFixed(1)}%
          </span>
        </div>
      </div>

      <div className="ob-inbody-chart-shell">
        {/* Y-Axis: BMI (kg/m²) */}
        <div className="ob-inbody-yaxis" aria-hidden="true">
          <span className="ob-inbody-axis-unit">
            BMI
            <small>kg/m²</small>
          </span>
          <span className="ob-inbody-ytick" style={{ top: '26%' }}>
            25.0
          </span>
          <span className="ob-inbody-ytick" style={{ top: '76%' }}>
            18.5
          </span>
        </div>

        {/* 11-Zone Clinical InBody Interactive Grid */}
        <div className="ob-inbody-grid-wrap">
          <div
            className="ob-inbody-grid"
            role="group"
            aria-label={tx(lang, '인바디 2D 체형 매트릭스', 'InBody 2D body type matrix')}
          >
            {INBODY_MATRIX_CELLS.map((cell) => {
              const isActive = cell.id === result.cellId;
              const rawLabel = isEn ? cell.labelEn : cell.labelKo;
              // Keep the active cell's name clear of the crosshair dot: push it to the
              // half of the cell the dot is not in.
              const dotInUpperHalf = isActive && result.coordY < cell.y + cell.h / 2;
              const labelPlacement = isActive ? (dotInUpperHalf ? 'is-label-bottom' : 'is-label-top') : '';
              return (
                <button
                  key={cell.id}
                  type="button"
                  data-inbody-cell={cell.id}
                  aria-pressed={isActive}
                  className={`ob-inbody-cell ${isActive ? 'is-active' : ''} ${labelPlacement}`}
                  style={{
                    left: `${cell.x}%`,
                    top: `${cell.y}%`,
                    width: `${cell.w}%`,
                    height: `${cell.h}%`,
                  }}
                  onClick={() => {
                    triggerHaptic('selection');
                    onSelectCell(cell.id);
                  }}
                >
                  <span className="ob-inbody-cell-label">{rawLabel}</span>
                </button>
              );
            })}

            {/* Live Crosshair Marker */}
            <div
              className="ob-inbody-crosshair"
              style={{
                left: `${result.coordX}%`,
                top: `${result.coordY}%`,
              }}
              aria-hidden="true"
            >
              <span className="ob-inbody-crosshair-h" />
              <span className="ob-inbody-crosshair-v" />
              <span className="ob-inbody-crosshair-dot" />
            </div>
          </div>

          {/* X-Axis: Body Fat % */}
          <div className="ob-inbody-xaxis" aria-hidden="true">
            <span className="ob-inbody-xtick" style={{ left: '25%' }}>
              {lowTick}
            </span>
            <span className="ob-inbody-xtick" style={{ left: '75%' }}>
              {highTick}
            </span>
            <span className="ob-inbody-xaxis-unit">
              {tx(lang, '체지방률(%)', 'Body Fat (%)')}
            </span>
          </div>
        </div>
      </div>

      <p className="ob-inbody-caption">
        {isEn ? result.summaryEn : result.summaryKo}
      </p>
    </div>
  );
}

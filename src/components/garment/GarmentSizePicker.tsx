import { useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  ALPHA_SIZE_OPTIONS,
  BOTTOM_INCH_DEFAULT,
  BOTTOM_INCH_MAX,
  BOTTOM_INCH_MIN,
  KR_NUMERIC_SIZE_OPTIONS,
  KR_WOMEN_SIZE_OPTIONS,
  SHOE_MM_DEFAULT,
  SHOE_MM_MAX,
  SHOE_MM_MIN,
  SHOE_MM_STEP,
  clampBottomInch,
  clampShoeMm,
  formatInchSizeTag,
  formatInchWaistHint,
  formatShoeSizeHint,
  formatShoeSizeTag,
  getDefaultSizeSystemForCategory,
  getSizeSystemsForCategory,
  parseGarmentSizeValue,
  sanitizeSizeTagInput,
  type GarmentSizeSystemKey,
  type SizePresetChip,
} from '../../utils/garmentSizeSystem.ts';
import { tx } from '../../utils/i18n.ts';

export interface GarmentSizePickerProps {
  readonly category: string;
  readonly value: string;
  readonly lang?: 'ko' | 'en';
  readonly onChange: (
    nextSize: string,
    meta?: { sizeSystem: GarmentSizeSystemKey; waistInch?: number }
  ) => void;
}

export default function GarmentSizePicker({
  category,
  value,
  lang = 'ko',
  onChange,
}: GarmentSizePickerProps) {
  const pickerId = useId();
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const systems = useMemo(() => getSizeSystemsForCategory(category), [category]);
  const parsed = useMemo(() => parseGarmentSizeValue(value, category), [value, category]);

  const [selectedSystem, setSelectedSystem] = useState<GarmentSizeSystemKey | null>(null);

  const allowedKeys = useMemo(() => new Set(systems.map((s) => s.key)), [systems]);
  const activeSystem: GarmentSizeSystemKey =
    selectedSystem && allowedKeys.has(selectedSystem)
      ? selectedSystem
      : value.trim() && allowedKeys.has(parsed.system)
        ? parsed.system
        : getDefaultSizeSystemForCategory(category);

  const isInchCommitted = parsed.system === 'inch' && parsed.numericValue !== null;
  const currentInch = isInchCommitted ? parsed.numericValue : BOTTOM_INCH_DEFAULT;

  const isShoeCommitted = parsed.system === 'shoe_mm' && parsed.numericValue !== null;
  const currentShoeMm = isShoeCommitted ? parsed.numericValue : SHOE_MM_DEFAULT;

  const handleSelectSystem = (nextSystem: GarmentSizeSystemKey) => {
    setSelectedSystem(nextSystem);
    if (nextSystem === 'inch' && !value.trim()) {
      onChange(formatInchSizeTag(BOTTOM_INCH_DEFAULT), {
        sizeSystem: 'inch',
        waistInch: BOTTOM_INCH_DEFAULT,
      });
    } else if (nextSystem === 'shoe_mm' && !value.trim()) {
      onChange(formatShoeSizeTag(SHOE_MM_DEFAULT), { sizeSystem: 'shoe_mm' });
    }
  };

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
    let nextIndex = -1;
    if (event.key === 'ArrowRight') {
      nextIndex = (currentIndex + 1) % systems.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (currentIndex - 1 + systems.length) % systems.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = systems.length - 1;
    }
    if (nextIndex < 0) return;
    event.preventDefault();
    const target = systems[nextIndex];
    if (!target) return;
    handleSelectSystem(target.key);
    tabRefs.current[target.key]?.focus();
  };

  const handleInchChange = (nextInch: number) => {
    const clamped = clampBottomInch(nextInch);
    setSelectedSystem('inch');
    onChange(formatInchSizeTag(clamped), { sizeSystem: 'inch', waistInch: clamped });
  };

  const handleShoeMmChange = (nextMm: number) => {
    const clamped = clampShoeMm(nextMm);
    setSelectedSystem('shoe_mm');
    onChange(formatShoeSizeTag(clamped), { sizeSystem: 'shoe_mm' });
  };

  const activeTabId = `${pickerId}-tab-${activeSystem}`;
  const activePanelId = `${pickerId}-panel-${activeSystem}`;

  const renderChipGrid = (
    options: readonly SizePresetChip[],
    systemKey: GarmentSizeSystemKey
  ) => (
    <div
      className="hig-size-chip-grid"
      role="group"
      aria-label={tx(lang, '사이즈 선택', 'Select size')}
    >
      {options.map((opt) => {
        const isSelected = value.trim().toUpperCase() === opt.value.toUpperCase();
        const subText = lang === 'en' ? opt.subEn : opt.subKo;
        return (
          <button
            key={opt.value}
            type="button"
            aria-pressed={isSelected}
            data-size-chip={opt.value}
            className={`hig-size-option-chip tabular-nums ${isSelected ? 'is-active' : ''}`}
            onClick={() => {
              setSelectedSystem(systemKey);
              onChange(opt.value, { sizeSystem: systemKey });
            }}
          >
            <span>{opt.label}</span>
            {subText && <span className="hig-size-option-sub">{subText}</span>}
          </button>
        );
      })}
    </div>
  );

  return (
    <div className="hig-size-picker" data-garment-size-picker="true" data-size-system={activeSystem}>
      <div className="hig-size-picker-head">
        <label htmlFor="add-garment-size-input" className="hig-field-label" style={{ margin: 0 }}>
          {tx(lang, '사이즈', 'Size')}
        </label>
        {value.trim() && (
          <span className="hig-size-picker-active-badge tabular-nums" data-active-size-badge="true">
            {value.trim()}
          </span>
        )}
      </div>

      <div
        className="hig-size-system-tabs"
        role="tablist"
        aria-label={tx(lang, '사이즈 표기 기준', 'Size system')}
      >
        {systems.map((sys, idx) => {
          const isSelected = activeSystem === sys.key;
          return (
            <button
              key={sys.key}
              ref={(el) => {
                tabRefs.current[sys.key] = el;
              }}
              id={`${pickerId}-tab-${sys.key}`}
              type="button"
              role="tab"
              aria-selected={isSelected}
              aria-controls={`${pickerId}-panel-${sys.key}`}
              tabIndex={isSelected ? 0 : -1}
              data-size-system-tab={sys.key}
              className={`hig-size-system-tab ${isSelected ? 'is-active' : ''}`}
              onClick={() => handleSelectSystem(sys.key)}
              onKeyDown={(e) => handleTabKeyDown(e, idx)}
            >
              {tx(lang, sys.labelKo, sys.labelEn)}
            </button>
          );
        })}
      </div>

      <div
        id={activePanelId}
        role="tabpanel"
        aria-labelledby={activeTabId}
        className="hig-size-tabpanel"
      >
        {activeSystem === 'inch' && (
          <div className="hig-size-slider-box" data-inch-slider-panel="true">
            <div className="hig-size-slider-readout">
              <div className="hig-size-slider-value-group">
                <span
                  className={`hig-size-slider-value tabular-nums ${isInchCommitted ? '' : 'is-preview'}`}
                >
                  {formatInchSizeTag(currentInch)}
                </span>
                {!isInchCommitted && (
                  <button
                    type="button"
                    className="hig-size-apply-default-btn"
                    onClick={() => handleInchChange(currentInch)}
                  >
                    {tx(lang, `${formatInchSizeTag(currentInch)} 선택`, `Use ${formatInchSizeTag(currentInch)}`)}
                  </button>
                )}
              </div>
              <span className="hig-size-slider-hint tabular-nums">
                {formatInchWaistHint(currentInch, lang)}
              </span>
            </div>
            <div className="hig-size-range-row">
              <button
                type="button"
                className="hig-size-step-btn"
                disabled={isInchCommitted && currentInch <= BOTTOM_INCH_MIN}
                aria-label={tx(lang, '1인치 줄이기', 'Decrease by 1 inch')}
                onClick={() => handleInchChange(currentInch - 1)}
              >
                −
              </button>
              <input
                type="range"
                min={BOTTOM_INCH_MIN}
                max={BOTTOM_INCH_MAX}
                step={1}
                value={currentInch}
                aria-label={tx(lang, '바지 허리 인치 선택', 'Select waist size in inches')}
                aria-valuetext={`${formatInchSizeTag(currentInch)} · ${formatInchWaistHint(currentInch, lang)}`}
                className="hig-size-range-input"
                onChange={(e) => handleInchChange(Number(e.target.value))}
                onPointerUp={() => {
                  if (!isInchCommitted) handleInchChange(currentInch);
                }}
              />
              <button
                type="button"
                className="hig-size-step-btn"
                disabled={isInchCommitted && currentInch >= BOTTOM_INCH_MAX}
                aria-label={tx(lang, '1인치 늘리기', 'Increase by 1 inch')}
                onClick={() => handleInchChange(currentInch + 1)}
              >
                +
              </button>
            </div>
            <div className="hig-size-scale-marks tabular-nums" aria-hidden="true">
              <span>{BOTTOM_INCH_MIN}&quot;</span>
              <span>28&quot;</span>
              <span>32&quot;</span>
              <span>36&quot;</span>
              <span>{BOTTOM_INCH_MAX}&quot;</span>
            </div>
          </div>
        )}

        {activeSystem === 'shoe_mm' && (
          <div className="hig-size-slider-box" data-shoe-slider-panel="true">
            <div className="hig-size-slider-readout">
              <div className="hig-size-slider-value-group">
                <span
                  className={`hig-size-slider-value tabular-nums ${isShoeCommitted ? '' : 'is-preview'}`}
                >
                  {formatShoeSizeTag(currentShoeMm)}
                </span>
                {!isShoeCommitted && (
                  <button
                    type="button"
                    className="hig-size-apply-default-btn"
                    onClick={() => handleShoeMmChange(currentShoeMm)}
                  >
                    {tx(lang, `${formatShoeSizeTag(currentShoeMm)} 선택`, `Use ${formatShoeSizeTag(currentShoeMm)}`)}
                  </button>
                )}
              </div>
              <span className="hig-size-slider-hint tabular-nums">
                {formatShoeSizeHint(currentShoeMm, lang)}
              </span>
            </div>
            <div className="hig-size-range-row">
              <button
                type="button"
                className="hig-size-step-btn"
                disabled={isShoeCommitted && currentShoeMm <= SHOE_MM_MIN}
                aria-label={tx(lang, '5mm 줄이기', 'Decrease by 5mm')}
                onClick={() => handleShoeMmChange(currentShoeMm - SHOE_MM_STEP)}
              >
                −
              </button>
              <input
                type="range"
                min={SHOE_MM_MIN}
                max={SHOE_MM_MAX}
                step={SHOE_MM_STEP}
                value={currentShoeMm}
                aria-label={tx(lang, '신발 사이즈 mm 선택', 'Select shoe size in millimeters')}
                aria-valuetext={`${formatShoeSizeTag(currentShoeMm)} · ${formatShoeSizeHint(currentShoeMm, lang)}`}
                className="hig-size-range-input"
                onChange={(e) => handleShoeMmChange(Number(e.target.value))}
                onPointerUp={() => {
                  if (!isShoeCommitted) handleShoeMmChange(currentShoeMm);
                }}
              />
              <button
                type="button"
                className="hig-size-step-btn"
                disabled={isShoeCommitted && currentShoeMm >= SHOE_MM_MAX}
                aria-label={tx(lang, '5mm 늘리기', 'Increase by 5mm')}
                onClick={() => handleShoeMmChange(currentShoeMm + SHOE_MM_STEP)}
              >
                +
              </button>
            </div>
            <div className="hig-size-scale-marks tabular-nums" aria-hidden="true">
              <span>{SHOE_MM_MIN}</span>
              <span>240</span>
              <span>260</span>
              <span>280</span>
              <span>{SHOE_MM_MAX}</span>
            </div>
          </div>
        )}

        {activeSystem === 'kr_women' && renderChipGrid(KR_WOMEN_SIZE_OPTIONS, 'kr_women')}
        {activeSystem === 'alpha' && renderChipGrid(ALPHA_SIZE_OPTIONS, 'alpha')}
        {activeSystem === 'kr_numeric' && renderChipGrid(KR_NUMERIC_SIZE_OPTIONS, 'kr_numeric')}
      </div>

      <div className="hig-size-direct-row">
        <input
          id="add-garment-size-input"
          type="text"
          className="hig-native-input hig-size-direct-input tabular-nums"
          placeholder={tx(
            lang,
            category === 'bottom'
              ? '직접 입력 (예: 30", 55, M)'
              : category === 'shoes'
                ? '직접 입력 (예: 265mm, US 9)'
                : '직접 입력 (예: 55, M, 100)',
            category === 'bottom'
              ? 'Direct input (e.g. 30", 55, M)'
              : category === 'shoes'
                ? 'Direct input (e.g. 265mm, US 9)'
                : 'Direct input (e.g. M, 55, 100)'
          )}
          value={value}
          onChange={(e) => {
            const safeRaw = sanitizeSizeTagInput(e.target.value);
            const nextParsed = parseGarmentSizeValue(safeRaw, category);
            if (safeRaw.trim() && activeSystem !== 'custom' && allowedKeys.has(nextParsed.system)) {
              setSelectedSystem(nextParsed.system);
            }
            onChange(safeRaw, {
              sizeSystem: nextParsed.system,
              ...(nextParsed.system === 'inch' && nextParsed.numericValue !== null
                ? { waistInch: nextParsed.numericValue }
                : {}),
            });
          }}
          maxLength={32}
        />
      </div>
    </div>
  );
}

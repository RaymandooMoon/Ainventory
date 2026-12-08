import React, { useEffect, useMemo, useState } from 'react';
import {
  buildHourlyTpoBreakdown,
  normalizeStudioTpo,
  type StudioPinSlotKey,
  type StudioTpoKey,
  type StudioTweakKey,
} from '../utils/hourlyTpoBreakdown.ts';
import type { HourlyWeatherSlot } from '../utils/liveWeatherClient.ts';
import '../styles/studioHourlyTpoSheet.css';

export interface StudioHourlyTpoSheetProps {
  readonly lang?: string;
  readonly weather?: {
    readonly date?: string;
    readonly tempMin?: number;
    readonly tempMax?: number;
    readonly avgTemp?: number;
    readonly precipProb?: number;
    readonly windSpeed?: number;
    readonly humidity?: number;
    readonly uvIndexMax?: number;
    readonly hourlySlots?: readonly HourlyWeatherSlot[];
  } | null;
  readonly tpoCategory?: string | null;
  readonly onSelectTpo?: (tpo: StudioTpoKey) => void;
  readonly equippedNames?: Partial<Record<StudioPinSlotKey, string | null | undefined>>;
  readonly onRequestTweak?: (payload: {
    tweak: StudioTweakKey;
    tpo: StudioTpoKey;
    pinnedSlots: readonly StudioPinSlotKey[];
  }) => void;
}

const TPO_OPTIONS: ReadonlyArray<{ key: StudioTpoKey; ko: string; en: string }> = [
  { key: 'office', ko: '오피스', en: 'Office' },
  { key: 'formal_dining', ko: '포멀', en: 'Formal' },
  { key: 'cafe_casual', ko: '캐주얼', en: 'Casual' },
  { key: 'travel', ko: '여행', en: 'Travel' },
];

const PIN_SLOTS: ReadonlyArray<{ key: StudioPinSlotKey; ko: string; en: string }> = [
  { key: 'outer', ko: '아우터', en: 'Outer' },
  { key: 'top', ko: '상의', en: 'Top' },
  { key: 'bottom', ko: '하의', en: 'Bottom' },
  { key: 'shoes', ko: '신발', en: 'Shoes' },
];

const TWEAK_OPTIONS: ReadonlyArray<{ key: StudioTweakKey; ko: string; en: string }> = [
  { key: 'warmer', ko: '더 따뜻하게', en: 'Warmer' },
  { key: 'relaxed', ko: '더 편하게', en: 'Relaxed' },
  { key: 'color_shift', ko: '배색 변주', en: 'Tone Shift' },
];

export const StudioHourlyTpoSheet: React.FC<StudioHourlyTpoSheetProps> = ({
  lang = 'ko',
  weather,
  tpoCategory,
  onSelectTpo,
  equippedNames,
  onRequestTweak,
}) => {
  const isKo = lang !== 'en';
  const [sheetOpen, setSheetOpen] = useState(false);
  const [localTpo, setLocalTpo] = useState<StudioTpoKey>(() => normalizeStudioTpo(tpoCategory));
  const [pinnedSlots, setPinnedSlots] = useState<StudioPinSlotKey[]>([]);
  const [activeTweak, setActiveTweak] = useState<StudioTweakKey | null>(null);

  const effectiveTpo = tpoCategory ? normalizeStudioTpo(tpoCategory) : localTpo;

  useEffect(() => {
    if (!sheetOpen) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSheetOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sheetOpen]);

  const breakdown = useMemo(
    () =>
      buildHourlyTpoBreakdown({
        weather,
        tpoCategory: effectiveTpo,
        equippedNames,
        tweakMode: activeTweak,
        pinnedSlots,
      }),
    [weather, effectiveTpo, equippedNames, activeTweak, pinnedSlots]
  );

  const handleSelectTpo = (next: StudioTpoKey) => {
    setLocalTpo(next);
    onSelectTpo?.(next);
  };

  const handleTogglePin = (slot: StudioPinSlotKey) => {
    setPinnedSlots((prev) =>
      prev.includes(slot) ? prev.filter((item) => item !== slot) : [...prev, slot]
    );
  };

  const handleTweak = (tweak: StudioTweakKey) => {
    setActiveTweak(tweak);
    onRequestTweak?.({
      tweak,
      tpo: effectiveTpo,
      pinnedSlots,
    });
  };

  return (
    <>
      {/* Variant A: Ultra-Minimal Floating Pill HUD */}
      <div
        className="studio-tpo-hud-bar"
        data-studio-hourly-tpo-hud="true"
        role="region"
        aria-label={isKo ? 'TPO 및 시간대별 AI 스타일링 분석' : 'TPO and hourly AI styling'}
      >
        <div className="studio-tpo-pill-group" role="group" aria-label="TPO">
          {TPO_OPTIONS.slice(0, 3).map((opt) => (
            <button
              key={opt.key}
              type="button"
              className={`studio-tpo-pill ${effectiveTpo === opt.key ? 'is-active' : ''}`}
              aria-pressed={effectiveTpo === opt.key}
              onClick={() => handleSelectTpo(opt.key)}
            >
              {isKo ? opt.ko : opt.en}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="studio-tpo-analyze-btn"
          data-studio-hourly-tpo-trigger="true"
          aria-expanded={sheetOpen}
          onClick={() => setSheetOpen(true)}
        >
          {isKo ? 'AI 스타일링 분석' : 'AI Styling Breakdown'}
        </button>
      </div>

      {/* Variant B: Expandable Editorial Precision Bottom Sheet */}
      {sheetOpen && (
        <div
          className="studio-tpo-sheet-backdrop"
          data-studio-hourly-tpo-sheet="true"
          role="dialog"
          aria-modal="true"
          aria-label={isKo ? '시간대별 날씨 · TPO 스타일링 분석' : 'Hourly Weather & TPO Breakdown'}
          onClick={(e) => {
            if (e.target === e.currentTarget) setSheetOpen(false);
          }}
        >
          <section className="studio-tpo-sheet">
            <div className="studio-tpo-sheet-handle" aria-hidden="true" />
            <div className="studio-tpo-sheet-head">
              <h3 className="studio-tpo-sheet-title">
                {isKo ? '시간대별 체감온도 · TPO 분석' : 'Hourly Feels-Like & TPO'}
              </h3>
              <button
                type="button"
                className="studio-tpo-sheet-close"
                aria-label={isKo ? '닫기' : 'Close'}
                onClick={() => setSheetOpen(false)}
              >
                ✕
              </button>
            </div>

            <div className="studio-hourly-grid">
              {breakdown.slots.map((slot) => (
                <div key={slot.slotKey} className="studio-hourly-card">
                  <span className="studio-hourly-slot-label">
                    {isKo ? slot.labelKo : slot.labelEn} {slot.hourLabel}
                  </span>
                  <span className="studio-hourly-temp">{slot.tempC}°C</span>
                  <span className="studio-hourly-meta">
                    {slot.slotKey === 'afternoon'
                      ? isKo
                        ? slot.uvLabelKo
                        : slot.uvLabelEn
                      : slot.slotKey === 'evening' && slot.precipProb >= 30
                        ? isKo
                          ? `비 ${slot.precipProb}%`
                          : `Rain ${slot.precipProb}%`
                        : isKo
                          ? `체감 ${slot.feelsLikeC}°C`
                          : `Feels ${slot.feelsLikeC}°C`}
                  </span>
                </div>
              ))}
            </div>

            <div className="studio-layering-alert">
              <span className="studio-layering-dot" aria-hidden="true" />
              <span>{isKo ? breakdown.layeringAlertKo : breakdown.layeringAlertEn}</span>
            </div>

            <div className="studio-tpo-selector-row" role="group" aria-label="TPO">
              {TPO_OPTIONS.map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  className={`studio-tpo-selector-btn ${
                    effectiveTpo === opt.key ? 'is-active' : ''
                  }`}
                  aria-pressed={effectiveTpo === opt.key}
                  onClick={() => handleSelectTpo(opt.key)}
                >
                  {isKo ? opt.ko : opt.en}
                </button>
              ))}
            </div>

            <div className="studio-rationale-card">
              <div className="studio-pin-row" role="group" aria-label={isKo ? '슬롯 고정' : 'Pin slots'}>
                {PIN_SLOTS.map((slot) => {
                  const isPinned = pinnedSlots.includes(slot.key);
                  return (
                    <button
                      key={slot.key}
                      type="button"
                      className={`studio-pin-chip ${isPinned ? 'is-pinned' : ''}`}
                      aria-pressed={isPinned}
                      onClick={() => handleTogglePin(slot.key)}
                    >
                      {isPinned
                        ? isKo
                          ? `고정 · ${slot.ko}`
                          : `Pinned · ${slot.en}`
                        : isKo
                          ? slot.ko
                          : slot.en}
                    </button>
                  );
                })}
              </div>

              <p className="studio-rationale-text">
                {isKo ? breakdown.rationaleKo : breakdown.rationaleEn}
              </p>

              <div className="studio-tweak-row">
                {TWEAK_OPTIONS.map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    className={`studio-tweak-btn ${activeTweak === opt.key ? 'is-active' : ''}`}
                    aria-pressed={activeTweak === opt.key}
                    onClick={() => handleTweak(opt.key)}
                  >
                    {isKo ? opt.ko : opt.en}
                  </button>
                ))}
              </div>
            </div>
          </section>
        </div>
      )}
    </>
  );
};

export default StudioHourlyTpoSheet;

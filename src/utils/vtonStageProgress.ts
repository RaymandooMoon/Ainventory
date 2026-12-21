export type VtonStageProgressPhase =
  | 'idle'
  | 'repairing_angle'
  | 'front_anchor'
  | 'turnaround_streaming';

export interface VtonStageProgressInput {
  aiLoading: boolean;
  progressiveBgAnglesLoading?: boolean;
  isRepairingAngle?: boolean;
  singleShot360?: boolean;
  readyAnglesCount?: number;
  totalAnglesCount?: number;
  elapsedMs?: number;
  activeAngleDeg?: number;
  equippedCount?: number;
  lang?: 'ko' | 'en' | string;
}

export interface VtonStageProgressState {
  visible: boolean;
  phase: VtonStageProgressPhase;
  badge: string;
  label: string;
  progressPct: number;
  readyAnglesCount: number;
  totalAnglesCount: number;
  /** Elapsed / typical wait readout shown under the label while the first look renders (e.g. "32초 · 보통 45초 안팎"). */
  hint?: string;
  /** True once the render has run past ~1.5x its typical duration, so the HUD can reassure instead of looking stuck. */
  isSlow?: boolean;
}

/** Typical end-to-end wait (server render + QC) for a single-shot 360° sheet vs a single front render. */
export const VTON_TYPICAL_WAIT_MS = Object.freeze({ direct360: 45000, single: 30000 });

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

/**
 * Computes a smooth, stage-aware progress readout and percentage for the Studio fitting HUD pill.
 * - During initial synthesis (`aiLoading`): advances smoothly along a realistic
 *   asymptotic time curve (10% -> 97%) calibrated to the typical wait across four clear fitting sub-stages (front-only or single-shot 360°).
 * - During 360° background angle streaming (`progressiveBgAnglesLoading`): reflects the real
 *   `readyAnglesCount / totalAnglesCount` fraction plus gentle intra-wave movement (capped at 97%).
 * - During single-angle repair (`isRepairingAngle`): shows exact angle badge and repair progress.
 */
export function computeVtonStageProgress(
  input: VtonStageProgressInput
): VtonStageProgressState {
  const isEn = input.lang === 'en';
  const total = Math.max(1, Math.round(Number(input.totalAnglesCount) || 8));
  const ready = clamp(Math.round(Number(input.readyAnglesCount) || 0), 0, total);
  const elapsed = Math.max(0, Number(input.elapsedMs) || 0);
  const angleDeg = Number.isFinite(Number(input.activeAngleDeg))
    ? Math.round(Number(input.activeAngleDeg))
    : 0;

  if (input.isRepairingAngle) {
    const pct = Math.round(clamp(16 + (1 - Math.exp(-elapsed / 6500)) * 76, 16, 92));
    return {
      visible: true,
      phase: 'repairing_angle',
      badge: `${angleDeg}°`,
      label: isEn
        ? `Refining ${angleDeg}° angle...`
        : `${angleDeg}° 각도를 정밀 교정하고 있어요`,
      progressPct: pct,
      readyAnglesCount: ready,
      totalAnglesCount: total,
    };
  }

  if (input.aiLoading) {
    const isDirect360 = input.singleShot360 !== false;
    const typicalMs = isDirect360 ? VTON_TYPICAL_WAIT_MS.direct360 : VTON_TYPICAL_WAIT_MS.single;
    // Calibrated to real render times (Gemini sheet + vision QC): ~80% at the typical wait,
    // ~94% at twice that, and never above 97% until the render actually resolves, so the bar
    // keeps moving instead of parking at a fixed value for most of the wait.
    const tauMs = typicalMs * 0.6;
    const pct = Math.round(clamp(10 + (1 - Math.exp(-elapsed / tauMs)) * 87, 10, 97));
    const itemCount = Math.max(0, Math.round(Number(input.equippedCount) || 0));
    const isSlow = elapsed >= typicalMs * 1.5;

    let label: string;
    if (isSlow) {
      label = isEn
        ? 'Taking a bit longer — re-checking fit quality'
        : '평소보다 오래 걸려요 · 핏 품질을 다시 확인하고 있어요';
    } else if (elapsed < 2400) {
      label = isEn
        ? itemCount > 0
          ? `Analyzing ${itemCount} items & body fit`
          : 'Analyzing outfit & body fit'
        : itemCount > 0
          ? `착장 ${itemCount}종과 체형을 분석하고 있어요`
          : '착장과 체형을 분석하고 있어요';
    } else if (isDirect360) {
      if (elapsed < 9500) {
        label = isEn
          ? 'Generating your 360° look in one pass'
          : '360° 전신 피팅을 한 번에 만들고 있어요';
      } else if (elapsed < 17500) {
        label = isEn
          ? 'Aligning fit across all 8 angles'
          : '앞·옆·뒤 8개 각도의 핏을 맞추고 있어요';
      } else if (elapsed < 30000) {
        label = isEn
          ? 'Fitting your 360° look to your body shape'
          : '체형에 맞춰 360° 핏을 다듬고 있어요';
      } else {
        label = isEn
          ? 'Finalizing your 360° look'
          : '360° 피팅을 마무리하고 있어요';
      }
    } else if (elapsed < 8500) {
      label = isEn
        ? 'Generating AI virtual try-on'
        : 'AI 가상 피팅 모델을 생성하고 있어요';
    } else if (elapsed < 15500) {
      label = isEn
        ? 'Refining fabric drape & fit details'
        : '원단 드레이프와 핏을 다듬고 있어요';
    } else {
      label = isEn
        ? 'Finalizing virtual try-on look'
        : '가상 피팅 결과를 마무리하고 있어요';
    }

    const elapsedSec = Math.floor(elapsed / 1000);
    const typicalSec = Math.round(typicalMs / 1000);
    const hint = isSlow
      ? isEn
        ? `${elapsedSec}s · almost there, hang tight`
        : `${elapsedSec}초 · 조금만 더 기다려 주세요`
      : isEn
        ? `${elapsedSec}s · usually about ${typicalSec}s`
        : `${elapsedSec}초 · 보통 ${typicalSec}초 안팎`;

    return {
      visible: true,
      phase: 'front_anchor',
      badge: isDirect360 ? (isEn ? '360° Fit' : '360° 피팅') : isEn ? 'AI Fit' : 'AI 피팅',
      label,
      progressPct: pct,
      readyAnglesCount: ready,
      totalAnglesCount: total,
      hint,
      isSlow,
    };
  }

  if (input.progressiveBgAnglesLoading && ready < total) {
    const completedBase = (ready / total) * 100;
    const stepSpan = (1 / total) * 100;
    const intraWaveBoost = (1 - Math.exp(-elapsed / 6000)) * (stepSpan * 0.82);
    const pct = Math.round(clamp(Math.max(14, completedBase + intraWaveBoost), 14, 97));

    return {
      visible: true,
      phase: 'turnaround_streaming',
      badge: `${ready}/${total}`,
      label: isEn
        ? `Rendering 360° angles (${ready}/${total})`
        : `360° 다각도 모델 생성 중 (${ready}/${total})`,
      progressPct: pct,
      readyAnglesCount: ready,
      totalAnglesCount: total,
    };
  }

  return {
    visible: false,
    phase: 'idle',
    badge: '',
    label: '',
    progressPct: 0,
    readyAnglesCount: ready,
    totalAnglesCount: total,
  };
}

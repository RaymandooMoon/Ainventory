export type SilhouetteGender = 'male' | 'female';

export interface SilhouetteShape {
  torso: string;
  legs: string;
}

const CX = 60;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

// Half-widths (viewBox units) of a reference build at BMI 22.
const BASE_HALF_WIDTHS: Record<SilhouetteGender, { shoulder: number; waist: number; hip: number }> = {
  male: { shoulder: 27, waist: 21, hip: 22 },
  female: { shoulder: 21, waist: 15, hip: 25 },
};

const round = (n: number) => Math.round(n * 10) / 10;

/**
 * Outline for the onboarding preview figure (viewBox 0 0 120 300): the frame follows the
 * chosen gender, and the waist and hips widen or narrow with BMI.
 */
export function buildSilhouetteShape(gender: SilhouetteGender, bmi: number): SilhouetteShape {
  const base = BASE_HALF_WIDTHS[gender] ?? BASE_HALF_WIDTHS.male;
  const safeBmi = Number.isFinite(bmi) ? bmi : 22;
  const build = clamp((safeBmi - 22) / 7, -0.5, 1.2);
  const shoulder = base.shoulder * (1 + 0.2 * build);
  const waist = base.waist * (1 + 0.95 * build);
  const hip = base.hip * (1 + 0.45 * build);

  const torso = [
    `M${round(CX - shoulder)} 62`,
    `Q${CX} 52 ${round(CX + shoulder)} 62`,
    `L${round(CX + waist)} 108`,
    `L${round(CX + hip)} 150`,
    `Q${CX} 158 ${round(CX - hip)} 150`,
    `L${round(CX - waist)} 108`,
    'Z',
  ].join(' ');

  const legTop = hip * 0.62;
  const ankle = 10 + 5 * build;
  const legs = `M${round(CX - legTop)} 152 L${round(CX - ankle)} 280 M${round(CX + legTop)} 152 L${round(CX + ankle)} 280`;

  return { torso, legs };
}

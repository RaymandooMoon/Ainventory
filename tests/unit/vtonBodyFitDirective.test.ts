import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildBodyTypePriorityDirective,
  buildGarmentFitDirective,
  describeBmiBuild,
  describeStature,
} from '../../server/vtonBodyFitDirective.js';
import {
  buildCompositeLookParts,
  computeVtonHashes,
  normalizeVtonProfile,
} from '../../server/vtonService.js';

const TRENCH = {
  id: 501,
  name: 'Stone Beige Gabardine Single Trench Coat',
  category: 'outer',
  subcategory: 'trench',
  colorName: 'stone beige',
  colorHex: '#C9B79C',
  fabric: 'cotton gabardine',
};
const SLACKS = {
  id: 502,
  name: 'Charcoal Wool Slacks',
  category: 'bottom',
  subcategory: 'slacks',
  colorName: 'charcoal',
  colorHex: '#3A3B3F',
  fabric: 'wool',
};
const DENIM_JACKET = {
  id: 503,
  name: 'Black Denim Trucker Jacket',
  category: 'outer',
  subcategory: 'denim_jacket',
  colorName: 'black',
  colorHex: '#16171A',
  fabric: 'denim',
};

function promptText(parts: Array<{ text?: string }>): string {
  return parts
    .filter((p) => typeof p?.text === 'string')
    .map((p) => p.text)
    .join('\n');
}

test('BMI and stature are described in words so different bodies read differently', () => {
  assert.match(describeBmiBuild(17.5), /very lean/);
  assert.match(describeBmiBuild(20), /slim/);
  assert.match(describeBmiBuild(27), /heavier-set/);
  assert.match(describeBmiBuild(32), /plus-size/);
  assert.equal(describeStature(146, 'female'), 'very petite, short');
  assert.equal(describeStature(168, 'female'), 'tall');
  assert.equal(describeStature(173, 'male'), 'average height');
});

test('body-type directive differs between a petite slim woman and a tall heavier-set woman', () => {
  const petite = normalizeVtonProfile({ gender: 'female', heightCm: 152, weightKg: 44 });
  const fuller = normalizeVtonProfile({ gender: 'female', heightCm: 172, weightKg: 82 });
  const a = buildBodyTypePriorityDirective(petite);
  const b = buildBodyTypePriorityDirective(fuller);
  assert.notEqual(a, b);
  assert.match(a, /152 cm and 44 kg/);
  assert.match(a, /petite/);
  assert.match(b, /172 cm and 82 kg/);
  assert.match(b, /heavier-set/);
  for (const text of [a, b]) {
    assert.match(text, /pose, camera angle and framing ONLY/);
    assert.match(text, /clearly different silhouettes/);
  }
});

test('proportion scales are spelled out only when they differ from average', () => {
  const wideHips = buildBodyTypePriorityDirective({
    gender: 'female',
    heightCm: 160,
    weightKg: 55,
    bmi: 21.5,
    shoulderScale: 0.92,
    hipScale: 1.14,
  });
  assert.match(wideHips, /slightly narrower shoulders/);
  assert.match(wideHips, /much broader hips/);
  const average = buildBodyTypePriorityDirective({ gender: 'male', heightCm: 173, weightKg: 68, bmi: 22.7 });
  assert.match(average, /close to average/);
});

test('garment-fit directive lists exactly the equipped items and adapts fit to the body', () => {
  const slots = { outer: TRENCH, bottom: SLACKS };
  const full = buildGarmentFitDirective({ heightCm: 165, weightKg: 80, bmi: 29.4 }, slots, ['outer', 'bottom']);
  const lean = buildGarmentFitDirective({ heightCm: 170, weightKg: 52, bmi: 18 }, slots, ['outer', 'bottom']);
  assert.match(full, /Stone Beige Gabardine Single Trench Coat \[outer\]/);
  assert.match(full, /Charcoal Wool Slacks \[bottom\]/);
  assert.match(full, /tension across the chest and stomach/);
  assert.match(full, /fill out through the hips and thighs/);
  assert.match(lean, /extra ease/);
  assert.match(lean, /roomy/);
  assert.match(full, /Never swap any of them/);
  assert.equal(buildGarmentFitDirective({}, {}, []), '');
});

test('composite prompt puts the body-type block and garment-fit block in, and they change with the body and outfit', () => {
  const slim = normalizeVtonProfile({ gender: 'female', heightCm: 158, weightKg: 46 });
  const fuller = normalizeVtonProfile({ gender: 'female', heightCm: 166, weightKg: 84 });

  const slimText = promptText(buildCompositeLookParts(slim, { outer: TRENCH, bottom: SLACKS }));
  const fullerText = promptText(buildCompositeLookParts(fuller, { outer: TRENCH, bottom: SLACKS }));
  const otherOutfitText = promptText(buildCompositeLookParts(fuller, { outer: DENIM_JACKET, bottom: SLACKS }));

  for (const text of [slimText, fullerText]) {
    assert.match(text, /BODY-TYPE PRIORITY/);
    assert.match(text, /GARMENT FIT ON THIS BODY/);
    // The body-type block comes before the long camera/pose block so it is weighted early.
    assert.ok(text.indexOf('BODY-TYPE PRIORITY') < text.indexOf('CAMERA'));
  }
  assert.match(slimText, /extra ease/);
  assert.match(fullerText, /tension across the chest and stomach/);
  assert.match(otherOutfitText, /Black Denim Trucker Jacket \[outer\]/);
  assert.doesNotMatch(otherOutfitText, /Trench Coat \[outer\]/);
});

test('different bodies in the same outfit never share a cache entry', () => {
  const slots = { outer: TRENCH, bottom: SLACKS };
  const a = computeVtonHashes(normalizeVtonProfile({ gender: 'female', heightCm: 158, weightKg: 46 }), slots);
  const b = computeVtonHashes(normalizeVtonProfile({ gender: 'female', heightCm: 166, weightKg: 84 }), slots);
  assert.notEqual(a.baseHash, b.baseHash);
  assert.notEqual(a.comboHash, b.comboHash);
});

test('a dress on its own gets dress drape notes, not trouser or coat notes, and slow renders read neutrally', () => {
  const dress = { id: 504, name: 'Navy Wrap Dress', category: 'dress', colorName: 'navy', colorHex: '#1D273B' };
  const text = buildGarmentFitDirective({ heightCm: 160, weightKg: 75, bmi: 29.3 }, { dress }, ['dress']);
  assert.match(text, /Dress or one-piece: the skirt drapes over fuller hips/);
  assert.doesNotMatch(text, /trousers|leg openings|coat or jacket hems/);
  assert.match(text, /clearly cut oversized, cropped or slim/);
  assert.doesNotMatch(describeStature(180, 'female'), /long-legged/);
});

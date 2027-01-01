import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { scoreOutfit } from '../../scripts/garment-eval/scoreOutfit.mjs';
import { estimateGeminiCostUsd } from '../../server/geminiCostPriceTable.js';

const box = (x: number, y: number) => [y * 1000 - 50, x * 1000 - 50, y * 1000 + 50, x * 1000 + 50];

describe('garment photo scoring', () => {
  const shirt = { part: ['top'], what: 'white shirt', at: [0.5, 0.5] };

  it('does not count another person’s garment at the same place as found', () => {
    const { rows, missed } = scoreOutfit([shirt], [{ person: 2, part: 'top', box_2d: box(0.5, 0.5) }]);
    assert.equal(rows[0].verdict, 'wrong');
    assert.equal(missed.length, 1);
  });

  it('does not count a garment of another kind as found', () => {
    const { rows, missed } = scoreOutfit([shirt], [{ person: 1, part: 'dress', box_2d: box(0.5, 0.5) }]);
    assert.equal(rows[0].verdict, 'wrong');
    assert.equal(missed.length, 1);
  });

  it('accepts two people numbered the other way round, but not a mix of both', () => {
    const truth = [
      { who: 'main', part: ['top'], what: 'black top', at: [0.6, 0.4] },
      { who: 'main', part: ['bottom'], what: 'black trousers', at: [0.6, 0.7] },
      { who: 'other', part: ['top'], what: 'red top', at: [0.3, 0.4] },
    ];
    const at = (person: number, part: string, x: number, y: number) => ({ person, part, box_2d: box(x, y) });
    assert.equal(scoreOutfit(truth, [at(2, 'top', 0.6, 0.4), at(2, 'bottom', 0.6, 0.7), at(1, 'top', 0.3, 0.4)]).missed.length, 0);
    assert.equal(scoreOutfit(truth, [at(2, 'top', 0.6, 0.4), at(1, 'bottom', 0.6, 0.7), at(1, 'top', 0.3, 0.4)]).missed.length, 1);
  });

  it('does not accept a dress read as trousers, a turned box or the whole picture as a box', () => {
    const dress = { part: ['dress'], what: 'red dress', at: [0.5, 0.5] };
    assert.equal(scoreOutfit([dress], [{ person: 1, part: 'bottom', box_2d: box(0.5, 0.5) }]).missed.length, 1);
    assert.equal(scoreOutfit([shirt], [{ person: 1, part: 'top', box_2d: [600, 600, 400, 400] }]).missed.length, 1);
    assert.equal(scoreOutfit([shirt], [{ person: 1, part: 'top', box_2d: [0, 0, 1000, 1000] }]).missed.length, 1);
  });

  it('gives the same count in any order of the answer', () => {
    const truth = [{ part: ['top'], what: 'shirt', at: [0.5, 0.4] }, { part: ['top'], what: 'vest', at: [0.5, 0.58] }];
    const middle = { person: 1, part: 'top', box_2d: box(0.5, 0.48) };
    const high = { person: 1, part: 'top', box_2d: box(0.5, 0.25) };
    assert.equal(scoreOutfit(truth, [middle, high]).missed.length, 0);
    assert.equal(scoreOutfit(truth, [high, middle]).missed.length, 0);
  });

  it('counts the same small thing listed twice as wrong', () => {
    const glasses = { part: ['accessory'], what: 'glasses', at: [0.5, 0.2] };
    const read = { person: 1, part: 'accessory', box_2d: box(0.5, 0.2) };
    assert.deepEqual(scoreOutfit([glasses], [read, read]).rows.map((r: { verdict: string }) => r.verdict).sort(), ['found', 'wrong']);
  });

  it('counts every garment of an unread photo as missed', () => {
    assert.equal(scoreOutfit([shirt], []).missed.length, 1);
  });
});

describe('list prices read on 2 January 2027', () => {
  const million = { promptTokens: 1e6 };
  it('prices the two models the app uses', () => {
    assert.equal(estimateGeminiCostUsd(million, 'gemini-4-hydrogen').costUsd, 1.5);
    assert.equal(estimateGeminiCostUsd(million, 'gemini-nano-banana-3').costUsd, 1.5);
    assert.equal(estimateGeminiCostUsd({ thoughtTokens: 1e6 }, 'gemini-nano-banana-3').costUsd, 7.5);
    assert.equal(estimateGeminiCostUsd({ outputTokens: 1e6, imageOutputTokens: 1e6 }, 'gemini-nano-banana-3').costUsd, 30);
  });
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getDayMeanTemp } from '../../src/utils/studioKnownTemps.ts';

test('the day mean comes from the low and the high, not from the feels-like figure', () => {
  assert.equal(getDayMeanTemp({ reading: 'live', avgTemp: -16, tempMin: -13, tempMax: -7 }), -10);
  assert.equal(getDayMeanTemp({ reading: 'live', avgTemp: -16 }), -16);
  assert.equal(getDayMeanTemp({ reading: 'unavailable', tempMin: -13, tempMax: -7 }), null);
});

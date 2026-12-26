import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { resolveOfficeIsNoir } from '../../src/dev-hq/exec-slice/officeSkins.ts';

describe('resolveOfficeIsNoir', () => {
  it('forces dark mode during daytime for OLED Warroom Noir', () => {
    assert.equal(resolveOfficeIsNoir(13.5, 'oled-noir'), true);
    assert.equal(resolveOfficeIsNoir(6.2, 'oled-noir'), true);
    assert.equal(resolveOfficeIsNoir(18.1, 'oled-noir'), true);
  });

  it('keeps solar-hour day and night switching for other skins', () => {
    assert.equal(resolveOfficeIsNoir(13.5, 'apple-mono'), false);
    assert.equal(resolveOfficeIsNoir(13.5, 'atelier-gold'), false);
    assert.equal(resolveOfficeIsNoir(13.5, 'midnight-cyan'), false);
    assert.equal(resolveOfficeIsNoir(18.2, 'apple-mono'), true);
    assert.equal(resolveOfficeIsNoir(6.1, 'apple-mono'), true);
  });
});

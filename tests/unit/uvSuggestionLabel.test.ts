import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildUvSmartSuggestion, uvCandidateLabel } from '../../src/utils/uvSmartAccessory.ts';

const HANGUL_RE = /[\uAC00-\uD7A3\u3131-\u318E]/;

describe('uvCandidateLabel', () => {
  it('returns Korean name in ko, exact English translation in en, and kind label when empty', () => {
    const capCandidate = {
      slotKey: 'acc_head' as const,
      kindLabelKo: '모자',
      kindLabelEn: 'Hat',
      garment: { id: 1, name: '코튼 트윌 아틀리에 볼캡' },
      isEquipped: false,
    };

    assert.equal(uvCandidateLabel(capCandidate, 'ko'), '코튼 트윌 아틀리에 볼캡');
    const enLabel = uvCandidateLabel(capCandidate, 'en');
    assert.equal(enLabel, 'Cotton Twill Atelier Ball Cap');
    assert.doesNotMatch(enLabel, HANGUL_RE);
    assert.equal(enLabel.includes('[object'), false);

    const eyewearCandidate = {
      slotKey: 'acc_eyes' as const,
      kindLabelKo: '선글라스',
      kindLabelEn: 'Sunglasses',
      garment: { id: 2, name: '아세테이트 아틀리에 아이웨어' },
      isEquipped: false,
    };
    const enEyewear = uvCandidateLabel(eyewearCandidate, 'en');
    assert.equal(enEyewear, 'Acetate Atelier Eyewear');
    assert.doesNotMatch(enEyewear, HANGUL_RE);
    assert.equal(enEyewear.includes('[object'), false);

    for (const emptyName of ['', '   ', undefined, null]) {
      const emptyGlasses = {
        slotKey: 'acc_eyes' as const,
        kindLabelKo: '선글라스',
        kindLabelEn: 'Sunglasses',
        garment: { id: 3, name: emptyName },
        isEquipped: false,
      };
      const emptyHat = {
        slotKey: 'acc_head' as const,
        kindLabelKo: '모자',
        kindLabelEn: 'Hat',
        garment: { id: 4, name: emptyName },
        isEquipped: false,
      };
      assert.equal(uvCandidateLabel(emptyGlasses, 'ko'), '선글라스');
      assert.equal(uvCandidateLabel(emptyGlasses, 'en'), 'Sunglasses');
      assert.equal(uvCandidateLabel(emptyHat, 'ko'), '모자');
      assert.equal(uvCandidateLabel(emptyHat, 'en'), 'Hat');
    }
  });

  it('builds two UV 9 candidates with plain string labels', () => {
    const closet = [
      {
        id: 11,
        name: '아세테이트 아틀리에 아이웨어',
        category: 'eyewear',
        subcategory: 'sunglasses',
        status: 'active',
      },
      {
        id: 12,
        name: '코튼 트윌 아틀리에 볼캡',
        category: 'headwear',
        subcategory: 'cap',
        status: 'active',
      },
    ];

    const suggestion = buildUvSmartSuggestion({
      weather: { uvIndex: 9, isDay: true },
      garments: closet,
      slots: {},
      lang: 'en',
    });

    assert.equal(suggestion.shouldSuggest, true);
    assert.equal(suggestion.uvIndex, 9);
    assert.equal(suggestion.candidates.length, 2);

    for (const cand of suggestion.candidates) {
      const ko = uvCandidateLabel(cand, 'ko');
      const en = uvCandidateLabel(cand, 'en');
      assert.equal(typeof ko, 'string');
      assert.equal(typeof en, 'string');
      assert.ok(ko.length > 0);
      assert.ok(en.length > 0);
      assert.equal(ko.includes('[object'), false);
      assert.equal(en.includes('[object'), false);
      assert.doesNotMatch(en, HANGUL_RE);
    }
  });
});

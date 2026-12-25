import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { before, describe, it } from 'node:test';
import { STARTER_HD_GARMENTS } from '../../src/shared/starterStyleCatalog.js';
import {
  buildItemSelectionReason,
  buildOutfitExplanation,
} from '../../src/shared/outfitExplanationBuilder.js';
import { buildOutfitRationaleNote } from '../../src/utils/outfitRationaleEngine.ts';
import { generateResaleListingCopy } from '../../src/utils/resaleListingKit.ts';
import {
  englishGarmentName,
  hasExactEnglishEntry,
  localizeColorName,
  localizeGarmentMemo,
  localizeGarmentName,
  preloadCatalogTranslations,
} from '../../src/utils/i18n.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');
const HANGUL_REGEX = /[\uAC00-\uD7A3\u3131-\u318E]/;

function extractObjectFieldStrings(source: string, field: string): string[] {
  const regex = new RegExp(`\\b${field}:\\s*(['"])((?:\\\\.|(?!\\1).)*)\\1`, 'g');
  const results: string[] = [];
  for (const match of source.matchAll(regex)) {
    results.push(match[2]);
  }
  return results;
}

function extractSeedTuples(source: string): Array<{ name: string; colorName: string; notes: string }> {
  const tupleRegex =
    /\[\s*'(?:husband|wife|sample)'\s*,\s*'([^']+)'\s*,\s*'[^']+'\s*,\s*'[^']+'\s*,\s*'([^']+)'\s*,\s*'#[0-9A-Fa-f]{6}'[\s\S]*?'\/seed\/[^']+'\s*,\s*'([^']+)'\s*,/g;
  const tuples: Array<{ name: string; colorName: string; notes: string }> = [];
  for (const match of source.matchAll(tupleRegex)) {
    tuples.push({
      name: match[1],
      colorName: match[2],
      notes: match[3],
    });
  }
  return tuples;
}

function uniqueKoreanStrings(values: Iterable<string>): string[] {
  return [...new Set([...values].map((v) => v.trim()).filter((v) => HANGUL_REGEX.test(v)))];
}

describe('Sample closet English dictionary coverage', () => {
  before(async () => {
    await preloadCatalogTranslations();
  });

  it('has exact English entries for every Korean garment name, color_name, and notes seeded in server/db.js', () => {
    const dbSource = fs.readFileSync(path.join(REPO_ROOT, 'server/db.js'), 'utf8');
    const objectNames = extractObjectFieldStrings(dbSource, 'name');
    const objectColors = extractObjectFieldStrings(dbSource, 'color_name');
    const objectNotes = extractObjectFieldStrings(dbSource, 'notes');
    const tuples = extractSeedTuples(dbSource);

    const names = uniqueKoreanStrings([...objectNames, ...tuples.map((t) => t.name)]);
    const colors = uniqueKoreanStrings([...objectColors, ...tuples.map((t) => t.colorName)]);
    const notes = uniqueKoreanStrings([...objectNotes, ...tuples.map((t) => t.notes)]);

    assert.ok(names.length >= 30, `Expected at least 30 Korean garment names in server/db.js, got ${names.length}`);
    assert.ok(colors.length >= 10, `Expected at least 10 Korean color names in server/db.js, got ${colors.length}`);
    assert.ok(notes.length >= 30, `Expected at least 30 Korean garment notes in server/db.js, got ${notes.length}`);

    const missingNames = names.filter((name) => !hasExactEnglishEntry('garment', name));
    assert.deepEqual(
      missingNames,
      [],
      `Missing exact English garment name entries for server/db.js seeds: ${missingNames.join(', ')}`
    );

    const missingColors = colors.filter((color) => !hasExactEnglishEntry('color', color));
    assert.deepEqual(
      missingColors,
      [],
      `Missing exact English color entries for server/db.js seeds: ${missingColors.join(', ')}`
    );

    const missingNotes = notes.filter((note) => !hasExactEnglishEntry('memo', note));
    assert.deepEqual(
      missingNotes,
      [],
      `Missing exact English memo entries for server/db.js seeds: ${missingNotes.join(', ')}`
    );

    for (const name of names) {
      const en = localizeGarmentName(name, 'en');
      assert.ok(en.length > 0 && !HANGUL_REGEX.test(en), `Expected clean English garment name for "${name}", got "${en}"`);
    }

    for (const color of colors) {
      const en = localizeColorName(color, 'en');
      assert.ok(en.length > 0 && !HANGUL_REGEX.test(en), `Expected clean English color for "${color}", got "${en}"`);
    }

    for (const note of notes) {
      const en = localizeGarmentMemo(note, 'en');
      assert.ok(en.length > 0 && !HANGUL_REGEX.test(en), `Expected clean English note for "${note}", got "${en}"`);
      assert.doesNotMatch(
        en,
        /\b(simulat\w*|test\w*)\b/i,
        `Shopper-facing note should not mention simulation or testing: "${en}"`
      );
    }
  });

  it('has exact English entries for every Korean garment name in src/shared/starterStyleCatalog.js', () => {
    const starterItems = STARTER_HD_GARMENTS.filter((item) => HANGUL_REGEX.test(item.name));
    assert.ok(starterItems.length >= 14, `Expected at least 14 starter garments, got ${starterItems.length}`);

    const missingNames = starterItems
      .map((item) => item.name)
      .filter((name) => !hasExactEnglishEntry('garment', name));
    assert.deepEqual(
      missingNames,
      [],
      `Missing exact English garment name entries for starterStyleCatalog.js: ${missingNames.join(', ')}`
    );

    for (const item of starterItems) {
      assert.equal(
        localizeGarmentName(item.name, 'en'),
        item.name_en,
        `Expected "${item.name}" to reuse starterStyleCatalog name_en`
      );
      if (HANGUL_REGEX.test(item.color_name)) {
        assert.equal(
          hasExactEnglishEntry('color', item.color_name),
          true,
          `Missing exact English color entry for starter color "${item.color_name}"`
        );
      }
    }
  });

  it('distinguishes exact entries from romanized fallbacks and preserves exact resolution with new color prefixes', () => {
    assert.equal(hasExactEnglishEntry('garment', '미등록 샘플 코트'), false);
    assert.equal(hasExactEnglishEntry('color', '네온 라임'), false);
    assert.equal(hasExactEnglishEntry('memo', '미등록 샘플 의류 설명'), false);

    assert.equal(hasExactEnglishEntry('color', '그린'), true);
    assert.equal(localizeColorName('그린', 'en'), 'Green');
    assert.equal(hasExactEnglishEntry('color', '누드 베이지'), true);
    assert.equal(localizeColorName('누드 베이지', 'en'), 'Nude Beige');
    assert.equal(hasExactEnglishEntry('color', '네이비/레드 체크'), true);
    assert.equal(localizeColorName('네이비/레드 체크', 'en'), 'Navy/Red Check');

    assert.equal(
      localizeGarmentName('누드 베이지 심리스 노라인 이너웨어 세트', 'en'),
      'Nude Beige Seamless No-Line Underwear Set'
    );
    assert.equal(
      localizeGarmentName('포레스트 그린 리사이클 나일론 스트릿 오버셔츠 블루종', 'en'),
      'Forest Green Recycled Nylon Street Overshirt Blouson'
    );
    assert.equal(
      localizeGarmentName('포레스트 그린 숄더 파이핑 스트릿 맨투맨', 'en'),
      'Forest Green Shoulder-Piping Street Sweatshirt'
    );
  });

  it('uses English garment names in English styling notes', () => {
    const top = { id: 1, name: '화이트 이집트 코튼 포플린 드레스 셔츠', category: 'top' };
    assert.equal(englishGarmentName(top), 'White Egyptian Cotton Poplin Dress Shirt');
    assert.equal(englishGarmentName({ ...top, name_en: 'My Shirt' }), 'My Shirt');
    const data = buildOutfitExplanation({ equippedSlots: { top } });
    const items = data.itemReasons;
    assert.ok(items.length > 0);
    for (const item of items) assert.doesNotMatch(item.nameEn, HANGUL_REGEX);
  });

  it('localizes garment colors in English outfit rationale while keeping Korean unchanged', () => {
    const slots = {
      outer: { id: 1, name: '네이비 버진 울 코트', color_name: '네이비' },
      top: { id: 2, name: '아이보리 메리노 크루넥 니트', color_name: '아이보리' },
    };
    const enColor =
      buildOutfitRationaleNote({ slots, lang: 'en' }).items.find((item) => item.key === 'color')
        ?.summary ?? '';
    const koColor =
      buildOutfitRationaleNote({ slots, lang: 'ko' }).items.find((item) => item.key === 'color')
        ?.summary ?? '';

    assert.match(enColor, /\bNavy\b/);
    assert.match(enColor, /\bIvory\b/);
    assert.doesNotMatch(enColor, HANGUL_REGEX);
    assert.match(koColor, /네이비 · 아이보리/);
  });

  it('localizes garment name and color in English resale listing copy while keeping Korean unchanged', () => {
    const garment = {
      name: '네이비 버진 울 코트',
      brand: 'Ainventory',
      color_name: '네이비',
      size: 'L',
      price: 200000,
      wear_count: 1,
    };
    const enCopy = generateResaleListingCopy(garment, 'danggeun', 'en');
    const koCopy = generateResaleListingCopy(garment, 'danggeun', 'ko');

    assert.equal(enCopy.title, 'Ainventory Navy Virgin Wool Coat (L)');
    assert.match(enCopy.body, /- Color: Navy/);
    assert.doesNotMatch(enCopy.title, HANGUL_REGEX);
    assert.doesNotMatch(enCopy.body, HANGUL_REGEX);
    assert.equal(
      generateResaleListingCopy({ ...garment, name_en: 'My Navy Coat' }, 'danggeun', 'en').title,
      'Ainventory My Navy Coat (L)'
    );
    assert.equal(koCopy.title, 'Ainventory 네이비 버진 울 코트 (L)');
    assert.match(koCopy.body, /• 색상: 네이비/);
  });

  it('picks the first listed color for slash-separated color names in English item reasons', () => {
    const whiteBlack = buildItemSelectionReason({
      garment: {
        id: 1,
        name: '화이트 더블 스트라이프 스트릿 크루 삭스',
        color_name: '화이트/블랙',
        category: 'socks',
      },
      slotKey: 'socks',
    });
    assert.match(whiteBlack.reasonEn, /\bwhite\b/);
    assert.doesNotMatch(whiteBlack.reasonEn, /\bblack\b/);
    assert.match(whiteBlack.reasonKo, /화이트\/블랙/);

    const blackWhite = buildItemSelectionReason({
      garment: { id: 2, name: '블랙 스트라이프 삭스', color_name: '블랙/화이트', category: 'socks' },
      slotKey: 'socks',
    });
    assert.match(blackWhite.reasonEn, /\bblack\b/);

    const single = buildItemSelectionReason({
      garment: { id: 3, name: '차콜 울 삭스', color_name: '차콜', category: 'socks' },
      slotKey: 'socks',
    });
    assert.match(single.reasonEn, /\bcharcoal\b/);
  });
});

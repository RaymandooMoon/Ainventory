import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

describe('StatsView outfit load failure handling', () => {
  it('shows a dash for active outfits and a retry button when outfits fail to load', () => {
    const src = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/StatsView.jsx'),
      'utf8'
    );

    const heroStart = src.indexOf('{/* 1. Wardrobe Vitality Hero Card');
    const heroEnd = src.indexOf('{/* 2. Personal Palette', heroStart);
    assert.ok(heroStart >= 0 && heroEnd > heroStart);
    const heroBlock = src.slice(heroStart, heroEnd);

    assert.match(heroBlock, /\{outfitsFailed \?/);
    assert.match(heroBlock, /activeOutfitCount=\{\/\*\* @type \{any\} \*\/ \('–'\)\}/);
    assert.match(heroBlock, /\{!utilizationLoading && \(/);
    assert.match(heroBlock, /onClick=\{\(\) => onRetryOutfits\?\.\(\)\}/);
    assert.match(heroBlock, /코디 수를 불러오지 못했어요 · 다시 시도/);
    assert.match(heroBlock, /Could not load outfits · Try again/);
    assert.match(heroBlock, /activeOutfitCount=\{activeOutfitCount\}/);
  });
});

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { getDefaultAppTabs } from '../../src/components/ui/navigationTabs.ts';

const ROOT = process.cwd();

describe('App primary navigation tab labels and single source of truth', () => {
  it('returns Korean labels in App order and paths when lang is ko', () => {
    const tabs = getDefaultAppTabs('ko');
    assert.deepEqual(
      tabs.map(({ key, label, path: routePath }) => ({ key, label, path: routePath })),
      [
        { key: 'outfits', label: '코디', path: '/' },
        { key: 'closet', label: '옷장', path: '/closet' },
        { key: 'calendar', label: '캘린더', path: '/calendar' },
        { key: 'stats', label: '통계', path: '/stats' },
      ]
    );
  });

  it('returns English labels in App order and paths when lang is en or english label mode is requested', () => {
    const expected = [
      { key: 'outfits', label: 'Outfits', path: '/' },
      { key: 'closet', label: 'Closet', path: '/closet' },
      { key: 'calendar', label: 'Calendar', path: '/calendar' },
      { key: 'stats', label: 'Stats', path: '/stats' },
    ];
    assert.deepEqual(
      getDefaultAppTabs('en').map(({ key, label, path: routePath }) => ({
        key,
        label,
        path: routePath,
      })),
      expected
    );
    assert.deepEqual(
      getDefaultAppTabs('ko', 'english').map(({ key, label, path: routePath }) => ({
        key,
        label,
        path: routePath,
      })),
      expected
    );
  });

  it('uses getDefaultAppTabs in App.jsx and localizes Outfits labels on the first screen', () => {
    const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.jsx'), 'utf8');
    const headerSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/studio/StudioTopHeaderBar.tsx'),
      'utf8'
    );
    const studioSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/OutfitStudioView.jsx'),
      'utf8'
    );

    assert.match(appSrc, /getDefaultAppTabs\(lang\)/);
    assert.doesNotMatch(appSrc, /\bFLOATING_TABS\b/);
    assert.match(headerSrc, /<h1 className="sr-only">\{tx\(lang, '코디', 'Outfits'\)\}<\/h1>/);
    assert.match(studioSrc, /aria-label=\{tx\(lang, '코디', 'Outfits'\)\}/);
  });
});

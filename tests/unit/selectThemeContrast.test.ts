import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const ROOT = process.cwd();
const SRC_DIR = path.join(ROOT, 'src');

interface CssRuleBlock {
  readonly selector: string;
  readonly declarations: ReadonlyMap<string, string>;
}

const KNOWN_SELECT_CLASSES = [
  'weather-city-select',
  'weather-popup-scenario-select',
  'weather-popup-city-select',
  'weather-popup-look-select',
  'studio-dropdown-select',
  'ai-hub-select',
  'select-input',
  'admin-console-role-select',
] as const;

const AUDITED_CSS_FILES = [
  'src/index.css',
  'src/styles/inventoryRarity.css',
  'src/styles/sharedClosetWishlist.css',
  'src/styles/alwaysOnAi.css',
  'src/components/StoreQuickCheckModal.css',
  'src/components/OutfitWardrobeDrawer.css',
] as const;

const UNDEFINED_TOKEN_PATTERN =
  /var\(\s*--(?:text-primary|text-secondary|hig-bg|hig-surface|hig-text|hig-text-secondary|hig-border|hig-border-strong)\b/;

function collectCssFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectCssFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.css')) {
      out.push(full);
    }
  }
  return out;
}

function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

function parseDeclarations(body: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const part of body.split(';')) {
    const colonIdx = part.indexOf(':');
    if (colonIdx === -1) continue;
    const prop = part.slice(0, colonIdx).trim().toLowerCase();
    const val = part.slice(colonIdx + 1).trim();
    if (prop && val) {
      map.set(prop, val);
    }
  }
  return map;
}

function parseCssRules(css: string): CssRuleBlock[] {
  const clean = stripCssComments(css);
  const rules: CssRuleBlock[] = [];
  const stack: Array<{ header: string; body: string; isAtWrapper: boolean }> = [];
  let cursor = 0;

  while (cursor < clean.length) {
    const nextOpen = clean.indexOf('{', cursor);
    const nextClose = clean.indexOf('}', cursor);

    if (nextOpen === -1 && nextClose === -1) break;

    if (nextOpen !== -1 && (nextClose === -1 || nextOpen < nextClose)) {
      const header = clean.slice(cursor, nextOpen).trim();
      const isAtWrapper =
        header.startsWith('@media') ||
        header.startsWith('@supports') ||
        header.startsWith('@layer') ||
        header.startsWith('@container') ||
        header.startsWith('@keyframes');
      stack.push({ header, body: '', isAtWrapper });
      cursor = nextOpen + 1;
    } else {
      const chunk = clean.slice(cursor, nextClose);
      const top = stack.pop();
      if (top) {
        if (!top.isAtWrapper && !top.header.startsWith('@')) {
          const decls = parseDeclarations(top.body + chunk);
          rules.push({ selector: top.header, declarations: decls });
        }
      }
      cursor = nextClose + 1;
    }
  }

  return rules;
}

function selectorTargetsSelect(selectorPart: string): boolean {
  const trimmed = selectorPart.trim();
  if (!trimmed) return false;
  if (/(?:^|[\s>+~(])select(?=$|[\s>+~.,:#[])/.test(trimmed)) return true;
  return KNOWN_SELECT_CLASSES.some((cls) =>
    new RegExp(`\\.${cls}(?=$|[\\s>+~.,:#\\[])`).test(trimmed)
  );
}

function isPseudoModifierOnly(selectorPart: string): boolean {
  return /:(?:hover|focus|focus-visible|focus-within|active)\b/.test(selectorPart);
}

function hasBackgroundDeclaration(decls: ReadonlyMap<string, string>): boolean {
  return decls.has('background') || decls.has('background-color');
}

function normalizeBaseSelector(selectorPart: string): string {
  return selectorPart
    .replace(/:(?:hover|focus|focus-visible|focus-within|active|disabled)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

describe('Select & filter control theme contrast CSS rules', () => {
  it('ensures every CSS rule setting a select color also sets or inherits a matching background', () => {
    const files = collectCssFiles(SRC_DIR);
    const violations: string[] = [];

    for (const file of files) {
      const rel = path.relative(ROOT, file).replace(/\\/g, '/');
      const rules = parseCssRules(fs.readFileSync(file, 'utf8'));
      const baseSelectorsWithBackground = new Set<string>();

      for (const rule of rules) {
        if (!hasBackgroundDeclaration(rule.declarations)) continue;
        for (const part of rule.selector.split(',')) {
          if (selectorTargetsSelect(part)) {
            baseSelectorsWithBackground.add(normalizeBaseSelector(part));
          }
        }
      }

      for (const rule of rules) {
        const colorVal = rule.declarations.get('color');
        if (!colorVal) continue;
        const normalizedColor = colorVal.replace(/\s*!important\s*$/i, '').trim().toLowerCase();
        if (normalizedColor === 'inherit' || normalizedColor === 'currentcolor') continue;
        if (hasBackgroundDeclaration(rule.declarations)) continue;

        for (const part of rule.selector.split(',')) {
          if (!selectorTargetsSelect(part)) continue;
          const base = normalizeBaseSelector(part);
          if (isPseudoModifierOnly(part) && baseSelectorsWithBackground.has(base)) continue;
          violations.push(`${rel}: "${part.trim()}" sets color (${colorVal}) without background`);
        }
      }
    }

    assert.deepEqual(violations, [], `Select color rules missing paired background:\n${violations.join('\n')}`);
  });

  it('defines global select option/optgroup and disabled colors from canonical tokens in src/index.css', () => {
    const rules = parseCssRules(fs.readFileSync(path.join(ROOT, 'src/index.css'), 'utf8'));
    const optionRule = rules.find(
      (rule) =>
        rule.selector.includes('select option') &&
        rule.selector.includes('select optgroup')
    );
    assert.ok(optionRule, 'src/index.css must declare select option / select optgroup colors');
    assert.equal(optionRule.declarations.get('background-color'), 'var(--bg-elevated)');
    assert.equal(optionRule.declarations.get('color'), 'var(--ink-primary)');

    const disabledRule = rules.find((rule) => rule.selector.includes('select:disabled'));
    assert.ok(disabledRule, 'src/index.css must declare select:disabled colors');
    assert.equal(disabledRule.declarations.get('background-color'), 'var(--bg-surface)');
    assert.equal(disabledRule.declarations.get('color'), 'var(--ink-muted)');
  });

  it('removes undefined color and surface tokens from audited stylesheet rules', () => {
    const violations: string[] = [];
    for (const rel of AUDITED_CSS_FILES) {
      const clean = stripCssComments(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
      const lines = clean.split('\n');
      for (let i = 0; i < lines.length; i += 1) {
        if (UNDEFINED_TOKEN_PATTERN.test(lines[i])) {
          violations.push(`${rel}:${i + 1} -> ${lines[i].trim()}`);
        }
      }
    }
    assert.deepEqual(violations, [], `Undefined theme tokens found:\n${violations.join('\n')}`);
  });

  it('uses theme tokens on Wardrobe rarity filter chips and shared closet segment buttons', () => {
    const rarityCss = stripCssComments(
      fs.readFileSync(path.join(ROOT, 'src/styles/inventoryRarity.css'), 'utf8')
    );
    assert.match(rarityCss, /\.inv-rarity-filter-chip\s*\{[\s\S]*?color:\s*var\(--ink-secondary\);/);
    assert.match(
      rarityCss,
      /\.inv-rarity-filter-chip\.is-active\s*\{[\s\S]*?background:\s*var\(--accent-mono\);[\s\S]*?color:\s*var\(--accent-mono-ink\);/
    );

    const sharedCss = stripCssComments(
      fs.readFileSync(path.join(ROOT, 'src/styles/sharedClosetWishlist.css'), 'utf8')
    );
    assert.match(sharedCss, /\.sc-mode-segment-btn\s*\{[\s\S]*?color:\s*var\(--ink-secondary\);/);
    assert.doesNotMatch(sharedCss, /\.sc-mode-segment-btn\s*\{[\s\S]*?#6e6e73/i);
  });
});

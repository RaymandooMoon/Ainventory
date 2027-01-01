// Tests for HQ demo banner integrity in icon mode and zero leaked Korean in English demo output.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { transformSync } from 'rolldown/utils';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { DEMO_COPY, resolveDemoStep } from '../../src/hq/demoData.ts';
import type { DemoDecision, DemoStepNumber } from '../../src/hq/demoData.ts';
import { HQ_AGENT_SOURCE_KINDS, HQ_AGENT_STATES, HQ_AGENT_SYMBOLS } from '../../src/shared/hqAgentEvent.ts';

const HANGUL_RE = /[\uAC00-\uD7A3\u3131-\u318E]/;

const views = registerHooks({
  load(url, context, next) {
    if (url.endsWith('.css')) return { format: 'module', shortCircuit: true, source: '' };
    if (!url.endsWith('.tsx')) return next(url, context);
    const source = transformSync(url, readFileSync(new URL(url), 'utf8'), { jsx: { runtime: 'automatic' } }).code;
    return { format: 'module', shortCircuit: true, source };
  },
});
const { DemoPage } = await import('../../src/hq/DemoPage.tsx');
views.deregister();

function collectStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') {
    out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, out);
  } else if (value !== null && typeof value === 'object') {
    for (const entry of Object.values(value)) collectStrings(entry, out);
  }
  return out;
}

describe('HQ demo banner and English copy', () => {
  it('keeps the full made-up data banner in both languages without shortBanner', () => {
    const pageSrc = readFileSync(new URL('../../src/hq/DemoPage.tsx', import.meta.url), 'utf8');
    const cssSrc = readFileSync(new URL('../../src/hq/demo.css', import.meta.url), 'utf8');

    assert.equal('shortBanner' in DEMO_COPY.ko, false);
    assert.equal('shortBanner' in DEMO_COPY.en, false);
    assert.equal(DEMO_COPY.ko.banner, '시연 · 가짜 자료');
    assert.equal(DEMO_COPY.en.banner, 'Demo · made-up data');
    assert.match(pageSrc, /<span>\{t\.banner\}<\/span>/);
    assert.doesNotMatch(pageSrc, /shortBanner/);

    assert.match(cssSrc, /\.hq-demo-banner\s*\{[^}]*min-width:\s*0/);
    assert.match(cssSrc, /\.hq-demo-banner span\s*\{[^}]*overflow-wrap:\s*break-word/);
    assert.match(cssSrc, /\.hq-demo-counter\s*\{[^}]*flex:\s*none/);

    for (const lang of ['ko', 'en'] as const) {
      const expected = lang === 'en' ? 'Demo · made-up data' : '시연 · 가짜 자료';
      const html = renderToStaticMarkup(createElement(DemoPage, { initialLang: lang }));
      const banner = html.match(/<p class="hq-demo-banner".*?<\/p>/)?.[0] ?? '';
      assert.ok(banner.replace(/<span class="hq-demo-word">.*?<\/span>/g, '').includes(expected), lang);
    }
  });

  it('leaves no Korean text in English demo HTML outside the language switcher link', () => {
    const html = renderToStaticMarkup(createElement(DemoPage, { initialLang: 'en' }));
    const withoutLangSwitch = html.replace(/<a[^>]*data-testid="hq-demo-lang-switch"[\s\S]*?<\/a>/, '');
    assert.doesNotMatch(withoutLangSwitch, HANGUL_RE);
  });

  it('has no Korean text in English demo dictionary entries or resolved demo steps', () => {
    for (const text of collectStrings(DEMO_COPY.en)) {
      assert.doesNotMatch(text, HANGUL_RE, text);
    }
    const steps: readonly DemoStepNumber[] = [1, 2, 3, 4, 5];
    const decisions: readonly DemoDecision[] = ['pending', 'approved', 'declined'];
    for (const step of steps) {
      for (const decision of decisions) {
        const record = resolveDemoStep(step, decision, 'en');
        assert.doesNotMatch(record.event.source.name, HANGUL_RE);
        assert.doesNotMatch(record.event.task, HANGUL_RE);
        for (const ev of record.event.evidence) {
          assert.doesNotMatch(ev.label, HANGUL_RE);
        }
      }
    }
    for (const state of HQ_AGENT_STATES) {
      assert.doesNotMatch(HQ_AGENT_SYMBOLS.state[state].label.en, HANGUL_RE, state);
    }
    for (const kind of HQ_AGENT_SOURCE_KINDS) {
      assert.doesNotMatch(HQ_AGENT_SYMBOLS.source[kind].label.en, HANGUL_RE, kind);
    }
  });
});

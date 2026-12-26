import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'node:test';

it('allows the mobile slash bar and notice row to wrap without squashing the input', () => {
  const css = readFileSync(new URL('../../src/dev-hq/exec-slice/execSuiteSlice.css', import.meta.url), 'utf8');
  const mobileBlock = css.slice(css.indexOf('@media (max-width: 860px)'));
  const ruleMatch = mobileBlock.match(/\.exec-slice-slash-bar\s*\{([^}]*)\}/);
  assert.ok(ruleMatch);
  assert.match(ruleMatch[1], /flex-wrap:\s*wrap\s*;/);
  assert.doesNotMatch(ruleMatch[1], /flex-wrap:\s*nowrap/);

  const tsx = readFileSync(new URL('../../src/dev-hq/exec-slice/execSliceDrawersView.tsx', import.meta.url), 'utf8');
  const noticeMatch = tsx.match(/data-testid="slice-slash-notice"[\s\S]*?>/);
  assert.ok(noticeMatch);
  assert.match(noticeMatch[0], /flexBasis:\s*'100%'/);
  assert.match(noticeMatch[0], /width:\s*'100%'/);
  assert.doesNotMatch(noticeMatch[0], /whiteSpace:\s*'nowrap'/);
});

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { renderPolicyPages } from '../../scripts/privacyNotices.ts';

const read = (page: string) => readFileSync(`site/public/${page}/index.html`, 'utf8');
const pages = { privacy: read('privacy'), deletion: read('account-deletion') };
const posted = '2027-12-15';
const midnight = new Date('2027-12-14T15:00:00Z');
const start = new Date('2028-01-13T15:00:00Z');
const before = (time: Date) => new Date(time.getTime() - 1);

test('draft and pre-publication builds leave both pages unchanged', () => {
  assert.deepEqual(renderPolicyPages(pages, null, midnight, false), pages);
  assert.deepEqual(renderPolicyPages(pages, posted, before(midnight), false), pages);
  for (const input of ['', '2027-02-29', '2027-2-01', 'invalid']) {
    assert.throws(() => renderPolicyPages(pages, input, midnight, false));
  }
});

test('advance notices share the KST calendar and keep the current rules', () => {
  const { privacy, deletion } = renderPolicyPages(pages, posted, midnight, false);
  for (const html of [privacy, deletion]) {
    assert.match(html, /2027년 12월 15일/);
    assert.match(html, /2028년 1월 14일/);
    assert.match(html, /December 15, 2027/);
    assert.match(html, /January 14, 2028/);
    assert.match(html, /시행 전/);
    assert.match(html, /Until then/);
    assert.match(html, /소유자/);
    assert.match(html, /recorded owner/);
  }
  assert.match(privacy, /stay in that closet/);
  assert.match(deletion, /stay visible to remaining members/);
  assert.doesNotMatch(deletion, /Cloudflare KV/);
  assert.match(privacy, /시행일 전에는/);
  assert.match(privacy, /before the effective date/);
  assert.equal(privacy.match(/datetime="2028-01-14"/g)?.length, 4);
  const leap = renderPolicyPages(pages, '2028-01-30', new Date('2028-02-01'), false);
  assert.match(leap.privacy, /February 29, 2028/);
  assert.match(leap.deletion, /2028년 2월 29일/);
});

test('the date alone cannot switch to in-force wording or authorize an early release', () => {
  assert.throws(() => renderPolicyPages(pages, null, start, true));
  assert.throws(() => renderPolicyPages(pages, posted, before(start), true));
  assert.deepEqual(renderPolicyPages(pages, posted, start, false), renderPolicyPages(pages, posted, midnight, false));
  const { privacy, deletion } = renderPolicyPages(pages, posted, start, true);
  for (const html of [privacy, deletion]) {
    assert.doesNotMatch(html, /위해 남습니다|계속 보여요|stay in that closet|stay visible|Until then|시행 전/);
    assert.match(html, /다른 구성원/);
    assert.match(html, /other members/i);
    assert.match(html, /코디/);
    assert.match(html, /without that garment/);
    assert.match(html, /같은 파일/);
    assert.match(html, /same file/);
  }
  assert.doesNotMatch(deletion, /Remove them before|탈퇴 전에 옷장에서|Photo files are deleted right away too/);
  assert.doesNotMatch(privacy, /before the effective date/);
  for (const page of [privacy, renderPolicyPages(pages, posted, midnight, false).privacy]) {
    for (const lang of ['ko', 'en']) {
      const section = pages.privacy.split(`id="changes-${lang}"`)[1].split('</aside>')[0];
      assert.ok(page.includes(section));
    }
    assert.match(page, /90일/);
    assert.match(page, /90 days/);
    assert.equal(page.match(/Cloudflare KV/g)?.length, 2);
    assert.match(page, /방문자 식별자/);
    assert.match(page, /visitor identifiers/);
    assert.match(page, /raw URLs, query strings and unrecognized source values/);
    assert.match(page, /미리 정한 목록/);
    assert.match(page, /referring domain, device type and a short source tag from a fixed list/);
    assert.match(page, /traffic totals/);
  }
});

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { GARMENT_CHANGE_RECORD_FROM } from '../../server/garmentChangeHistoryService.js';
import { MEMBER_RETURN_RECORD_FROM } from '../../server/memberReturnService.js';
import { renderPolicyPages } from '../../scripts/privacyNotices.ts';

const read = (page: string) => readFileSync(`site/public/${page}/index.html`, 'utf8');
const pages = { privacy: read('privacy'), deletion: read('account-deletion') };
const posted = '2027-12-15';
const midnight = new Date('2027-12-14T15:00:00Z');
const start = new Date('2028-01-13T15:00:00Z');
const off = { closure: false, visits: false };
const closureOnly = { closure: true, visits: false };
const visitsOnly = { closure: false, visits: true };
const both = { closure: true, visits: true };
const before = (time: Date) => new Date(time.getTime() - 1);

test('draft and pre-publication builds leave both pages unchanged', () => {
  assert.deepEqual(renderPolicyPages(pages, null, midnight, off), pages);
  assert.deepEqual(renderPolicyPages(pages, posted, before(midnight), off), pages);
  for (const input of ['', '2027-02-29', '2027-2-01', 'invalid']) {
    assert.throws(() => renderPolicyPages(pages, input, midnight, off));
  }
});

test('advance notices share the KST calendar and keep the current rules', () => {
  const { privacy, deletion } = renderPolicyPages(pages, posted, midnight, off);
  for (const html of [privacy, deletion]) {
    assert.match(html, /2027년 12월 15일/);
    assert.match(html, /2028년 1월 14일/);
    assert.match(html, /December 15, 2027/);
    assert.match(html, /January 14, 2028/);
    assert.match(html, /시행 예정일/);
    assert.match(html, /Planned start/);
    assert.match(html, /소유자/);
    assert.match(html, /recorded owner/);
  }
  assert.match(privacy, /stay in that closet/);
  assert.match(deletion, /stay visible to remaining members/);
  assert.doesNotMatch(deletion, /Cloudflare KV/);
  assert.match(privacy, /시행 예정일 전에는/);
  assert.match(privacy, /before the planned start date/);
  assert.equal(privacy.match(/datetime="2028-01-14"/g)?.length, 4);
  const leap = renderPolicyPages(pages, '2028-01-30', new Date('2028-02-01'), off);
  assert.match(leap.privacy, /February 29, 2028/);
  assert.match(leap.deletion, /2028년 2월 29일/);
});

test('a delayed release leaves the current rule in place and visit logging off', () => {
  const late = renderPolicyPages(pages, posted, new Date('2028-02-10T15:00:00Z'), off);
  for (const html of [late.privacy, late.deletion]) {
    assert.match(html, /실제로 시행할 때까지/);
    assert.match(html, /until we put the new rule into effect/);
    assert.match(html, /현재 적용 중/);
    assert.match(html, /Current rule/);
    assert.doesNotMatch(html, /In effect ·|시행 중 ·|· Effective <time|· 시행일 <time/);
  }
  assert.match(late.privacy, /기능을 켜기 전까지는/);
  assert.match(late.privacy, /until we turn on logging/);
  assert.match(late.privacy, /stay in that closet/);
  assert.match(late.deletion, /stay visible to remaining members/);
});

test('the date alone cannot switch to in-force wording or authorize an early release', () => {
  for (const flags of [closureOnly, visitsOnly, both]) {
    assert.throws(() => renderPolicyPages(pages, null, start, flags), /without a notice date/);
    assert.throws(() => renderPolicyPages(pages, posted, before(start), flags), /30-day notice period/);
  }
  assert.deepEqual(renderPolicyPages(pages, posted, start, off), renderPolicyPages(pages, posted, midnight, off));
  const { privacy, deletion } = renderPolicyPages(pages, posted, start, both);
  for (const html of [privacy, deletion]) {
    assert.doesNotMatch(html, /위해 남습니다|계속 보여요|stay in that closet|stay visible|Current rule|현재 적용 중/);
    assert.match(html, /다른 구성원/);
    assert.match(html, /other members/i);
    assert.match(html, /코디/);
    assert.match(html, /without that garment/);
    assert.match(html, /같은 파일/);
    assert.match(html, /same file/);
  }
  assert.doesNotMatch(deletion, /Remove them before|탈퇴 전에 옷장에서|Photo files are deleted right away too/);
  assert.doesNotMatch(privacy, /before the planned start date|기능을 켜기 전까지는/);
  for (const page of [privacy, renderPolicyPages(pages, posted, midnight, off).privacy]) {
    for (const lang of ['ko', 'en']) {
      const section = pages.privacy.split(`id="changes-${lang}"`)[1].split('</aside>')[0];
      assert.ok(page.includes(section));
    }
    assert.doesNotMatch(page, /열 때마다 서버에 한 건씩|one record each time/);
    assert.match(page, /자동 요청은 최대한 제외/);
    assert.match(page, /기록 저장에 실패해도 서버는 페이지를 전송합니다/);
    assert.match(page, /exclude known automated requests where possible/);
    assert.match(page, /If saving a record fails, the server still sends the page/);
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

test('each notice can take effect independently at KST midnight or after a delay', () => {
  for (const time of [start, new Date('2028-03-01T00:00:00Z')]) {
    const waiting = renderPolicyPages(pages, posted, time, off);
    const closure = renderPolicyPages(pages, posted, time, closureOnly);
    const visits = renderPolicyPages(pages, posted, time, visitsOnly);
    const effective = renderPolicyPages(pages, posted, time, both);

    assert.equal(visits.deletion, waiting.deletion);
    assert.equal(closure.deletion, effective.deletion);
    assert.match(visits.privacy, /stay in that closet/);
    assert.doesNotMatch(closure.privacy, /stay in that closet/);
    for (const lang of ['ko', 'en']) {
      const notice = (html: string, topic: string) => {
        const section = html.split(`aria-labelledby="${topic}-${lang}">`)[1]?.split('</aside>')[0];
        assert.ok(section);
        return section;
      };
      assert.equal(notice(closure.privacy, 'closure'), notice(effective.privacy, 'closure'));
      assert.equal(notice(closure.privacy, 'visits'), notice(waiting.privacy, 'visits'));
      assert.equal(notice(visits.privacy, 'closure'), notice(waiting.privacy, 'closure'));
      assert.equal(notice(visits.privacy, 'visits'), notice(effective.privacy, 'visits'));
      assert.match(notice(closure.privacy, 'closure'), /시행 중 ·|In effect ·/);
      assert.match(notice(visits.privacy, 'visits'), /시행 중 ·|In effect ·/);
      assert.match(notice(closure.privacy, 'visits'), /30일 전 변경 예고|30-day advance notice/);
      assert.match(notice(visits.privacy, 'closure'), /30일 전 변경 예고|30-day advance notice/);
    }
  }
});

test('new member and garment records are announced in both languages and do not start early', () => {
  const html = renderPolicyPages(pages, '2026-12-28', new Date('2027-01-02T03:00:00Z'), off).privacy;
  for (const lang of ['ko', 'en']) {
    const notice = html.split(`aria-labelledby="records-${lang}"`)[1].split('</aside>')[0];
    assert.match(notice, /datetime="2027-01-02"/);
    assert.match(notice, /datetime="2027-02-02"/);
    assert.equal(notice.match(lang === 'ko' ? /2027년 2월 2일 전/g : /before February 2, 2027/g)?.length, 2);
  }
  assert.equal(html.match(/이전 주인의 계정 식별값/g)?.length, 2);
  assert.equal(html.match(/the earlier owner's account ID/g)?.length, 2);
  for (const from of [GARMENT_CHANGE_RECORD_FROM, MEMBER_RETURN_RECORD_FROM] as Array<string | null>) {
    assert.ok(from === null || from >= '2027-02-02', 'records start only after the announced date');
  }
});

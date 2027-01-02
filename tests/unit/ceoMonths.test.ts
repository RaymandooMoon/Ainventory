import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import '../../site/public/ceo/js/months.js';

type Year = { y: number; now: boolean; ta: number; erp: number; acc: number; cap: number; re: number };
type Data = {
  month: string; total: number; years: Year[]; rows: number[]; ends: number[]; glass: number; split: [string, number][]; units: number;
  side: Record<'a' | 'b', { place: number[][]; bin: number[]; count: number[]; cols: number[] }>; pick: Record<string, string>; sum: Record<string, number>;
};
const months = (globalThis as unknown as { CEO_MONTHS: { data: (now: number) => Data; render: (d: Data) => Record<string, string>; fill: (html: string, now: number) => string } }).CEO_MONTHS;
const at = (iso: string) => months.data(Date.parse(iso));
const source = fs.readFileSync('site/public/ceo/index.html', 'utf8');
const text = (html: string, lang: 'ko' | 'en') =>
  html.replace(new RegExp(`<span lang="${lang === 'ko' ? 'en' : 'ko'}">[^<]*</span>`, 'g'), '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

const CASES: [string, string, number, number, number][] = [
  // moment, month in Seoul, all months, months at the present company, columns of years
  ['2026-12-31T23:59:59+09:00', '2026-12', 123, 40, 9],
  ['2027-01-01T00:00:00+09:00', '2027-01', 124, 41, 10],
  ['2027-02-01T00:00:00+09:00', '2027-02', 125, 42, 10],
  ['2028-01-01T00:00:00+09:00', '2028-01', 136, 53, 11],
  ['2035-08-15T12:00:00+09:00', '2035-08', 227, 144, 18],
];

describe('the months on /ceo/ grow by themselves', () => {
  for (const [moment, month, total, here, columns] of CASES) {
    it(`balances in ${month}`, () => {
      const d = at(moment);
      assert.deepEqual([d.month, d.total, d.split[4][1], d.years.length], [month, total, here, columns]);
      for (const v of d.years) {
        assert.equal(v.erp + v.acc, v.ta);
        assert.equal(v.cap + v.re, v.ta);
        assert.equal(d.sum[v.y], v.ta);
      }
      const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
      assert.equal(d.glass, 19);
      assert.equal(sum(d.rows), total);
      assert.equal(d.ends.at(-1), total);
      assert.equal(sum(d.split.map((s) => s[1])) + d.glass, total);
      for (const side of ['a', 'b'] as const) {
        const s = d.side[side];
        assert.equal(s.place.length, total);
        assert.equal(sum(s.count), total);
        assert.equal(new Set(s.place.map(String)).size, total, 'every bead has a place of its own');
        assert.ok(Math.max(...s.place.map((p) => p[1])) < 7, 'the piles stay inside the tray');
        assert.ok(Math.max(...s.place.map((p) => p[0] + p[2])) + 1.5 <= d.units + 0.01);
      }
      for (const [key, marks] of Object.entries(d.pick)) assert.equal(marks.replaceAll('0', '').length, d.sum[key], key);
      const r = months.render(d);
      assert.equal(r.table.match(/<th scope="col">/g)?.length, columns + 1);
      for (const row of r.table.match(/<tr class[\s\S]*?<\/tr>/g) ?? []) assert.equal(row.match(/<td/g)?.length, columns + 1);
    });
  }

  it('keeps the closed years as they were', () => {
    const old = at('2026-12-31T12:00:00+09:00'), later = at('2028-01-01T00:00:00+09:00');
    assert.deepEqual(old.ends, [27, 39, 51, 63, 75, 87, 99, 111, 123]);
    assert.deepEqual(later.ends.slice(0, 9), old.ends);
    assert.deepEqual(old.rows, [14, 13, 12, 12, 12, 12, 12, 12, 12, 12]);
  });

  it('goes by the month in Seoul, wherever the reader is', () => {
    // the same moment: New Year in Seoul, still December 31 in Los Angeles
    assert.equal(at('2026-12-31T07:00:00-08:00').month, '2027-01');
    assert.equal(at('2026-12-31T06:59:59-08:00').month, '2026-12');
    const zone = process.env.TZ;
    for (const tz of ['America/Los_Angeles', 'Pacific/Kiritimati', 'Asia/Seoul']) {
      process.env.TZ = tz;
      assert.equal(at('2027-01-01T00:00:00+09:00').total, 124, tz);
    }
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });

  it('says that the running year is not over', () => {
    const r = months.render(at('2027-01-02T12:00:00+09:00'));
    assert.equal(r.per.replace(/<[^>]+>/g, '|').replace(/\|+/g, '|'), '|2027년 1월 2일 현재|2026년 12월 31일 현재|As of January 2, 2027|As of December 31, 2026|');
    const next = months.render(at('2026-12-31T23:59:59+09:00')).per + months.render(at('2028-02-29T00:00:00+09:00')).per;
    assert.ok(next.includes('2026년 12월 31일 현재') && next.includes('2025년 12월 31일 현재') && next.includes('2028년 2월 29일 현재') && next.includes('2027년 12월 31일 현재'));
    assert.ok(text(r.notecap, 'ko').startsWith('졸업 전에 일한 19개월(2011.09 ~ 2013.03)'));
    assert.ok(text(r.table, 'ko').includes('2027.01'));
    assert.ok(text(r.cnt4, 'ko').endsWith('구슬 41개') && text(r.cnt4, 'en').endsWith('41 beads'));
  });

  it('has no number of months written by hand in the page', () => {
    for (const name of ['total', 'pile', 'per', 'binsa', 'binsb', 'table', 'notecap', 'noteunit', 'cnt0', 'cnt1', 'cnt2', 'cnt3', 'cnt4', 'cnt5']) {
      assert.ok(source.includes(`data-m="${name}"`) && source.includes(`>{{M:${name}}}<`), name);
    }
    assert.doesNotMatch(source, /구슬 \d+개|\d+ beads|\b12[3-9] (?:beads|months)/);
    assert.doesNotMatch(months.fill(source, Date.parse('2027-01-02T12:00:00+09:00')), /\{\{M:/);
  });
});

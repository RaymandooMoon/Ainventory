import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

function loadResetHelpers() {
  const src = fs.readFileSync(
    path.join(REPO_ROOT, 'src/components/ai/AiConnectorSettingsPanel.tsx'),
    'utf8'
  );
  const start = src.indexOf('function getNextUtcMonthResetDate(');
  const end = src.indexOf('export default function AiConnectorSettingsPanel(', start);
  assert.ok(start >= 0 && end > start);

  const jsCode = src
    .slice(start, end)
    .replace('(periodYm?: string, nowMs = Date.now()): Date', '(periodYm, nowMs = Date.now())')
    .replace('periodYm: string | undefined,', 'periodYm,')
    .replace("lang: 'ko' | 'en',", 'lang,')
    .replace('timeZone?: string,', 'timeZone,')
    .replace('): string {', ') {');

  return new Function(
    `${jsCode}; return { getNextUtcMonthResetDate, formatNextUtcMonthResetLabel };`
  )() as {
    getNextUtcMonthResetDate: (periodYm?: string, nowMs?: number) => Date;
    formatNextUtcMonthResetLabel: (
      periodYm: string | undefined,
      lang: 'ko' | 'en',
      timeZone?: string,
      nowMs?: number
    ) => string;
  };
}

describe('AiConnectorSettingsPanel UTC month reset label', () => {
  it('computes the start of the next UTC month and formats it in the caller time zone', () => {
    const { getNextUtcMonthResetDate, formatNextUtcMonthResetLabel } = loadResetHelpers();

    assert.equal(getNextUtcMonthResetDate('2026-12').toISOString(), '2027-01-01T00:00:00.000Z');
    assert.equal(getNextUtcMonthResetDate('2026-02').toISOString(), '2026-03-01T00:00:00.000Z');
    assert.equal(
      getNextUtcMonthResetDate('2026-13', Date.parse('2026-05-31T23:59:59Z')).toISOString(),
      '2026-06-01T00:00:00.000Z'
    );
    assert.equal(
      getNextUtcMonthResetDate(undefined, Date.parse('2026-12-26T15:30:00Z')).toISOString(),
      '2027-01-01T00:00:00.000Z'
    );

    assert.match(formatNextUtcMonthResetLabel('2026-12', 'ko', 'Asia/Seoul'), /1월\s*1일.*9:00/);
    assert.match(formatNextUtcMonthResetLabel('2026-12', 'en', 'Asia/Seoul'), /Jan\s*1.*9:00\s*AM/);
    assert.match(formatNextUtcMonthResetLabel('2026-12', 'en', 'America/New_York'), /Dec\s*31.*7:00\s*PM/);
    assert.match(formatNextUtcMonthResetLabel('2026-04', 'en', 'America/New_York'), /Apr\s*30.*8:00\s*PM/);
    assert.equal(
      formatNextUtcMonthResetLabel('2026-12', 'en', 'Invalid/Zone'),
      '2027-01-01 00:00 UTC'
    );
  });

  it('replaces the vague monthly 1st reset copy with the local reset moment in both languages', () => {
    const src = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/ai/AiConnectorSettingsPanel.tsx'),
      'utf8'
    );

    assert.equal(src.includes('매월 1일 초기화'), false);
    assert.equal(src.includes('Resets monthly'), false);
    assert.ok(src.includes('formatNextUtcMonthResetLabel(managedCredits.periodYm, lang)'));
    assert.ok(src.includes('에 초기화돼요'));
    assert.ok(src.includes('Resets ${nextResetLabel}'));
  });
});

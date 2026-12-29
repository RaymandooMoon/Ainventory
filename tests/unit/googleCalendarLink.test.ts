import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  GOOGLE_CALENDAR_MAX_DETAILS_LENGTH,
  GOOGLE_CALENDAR_TEMPLATE_BASE_URL,
  buildGoogleCalendarUrl,
  formatGoogleCalendarDates,
  sanitizeCalendarDetails,
  selectPrimaryCalendarEntry,
} from '../../src/shared/googleCalendarLink.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');
const SOURCE_EXTENSIONS = new Set(['.js', '.jsx', '.ts', '.tsx']);
const REGEX_START_KEYWORDS = new Set([
  'return',
  'throw',
  'case',
  'delete',
  'void',
  'typeof',
  'yield',
  'await',
  'in',
  'instanceof',
  'new',
  'of',
  'else',
  'do',
]);
const STRING_PRECEDING_KEYWORDS = new Set([
  'return',
  'case',
  'in',
  'of',
  'typeof',
  'void',
  'delete',
  'throw',
  'yield',
  'await',
  'else',
]);

function collectSourceFiles(dirPath: string): string[] {
  const files: string[] = [];
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectSourceFiles(fullPath));
    } else if (entry.isFile() && SOURCE_EXTENSIONS.has(path.extname(entry.name))) {
      files.push(fullPath);
    }
  }
  return files.sort();
}

function countPrecedingBackslashes(text: string, index: number): number {
  let count = 0;
  for (let i = index - 1; i >= 0 && text[i] === '\\'; i -= 1) {
    count += 1;
  }
  return count;
}

function isLikelyContraction(source: string, index: number): boolean {
  if (source[index] !== "'" || index === 0 || index + 1 >= source.length) return false;
  if (!/[A-Za-z]/.test(source[index - 1]) || !/[A-Za-z]/.test(source[index + 1])) return false;
  let start = index - 1;
  while (start > 0 && /[A-Za-z0-9_$]/.test(source[start - 1])) {
    start -= 1;
  }
  return !STRING_PRECEDING_KEYWORDS.has(source.slice(start, index));
}

function findLookbehindLocations(source: string): { line: number; token: string }[] {
  const hits: { line: number; token: string }[] = [];
  let line = 1;
  let i = 0;
  let canStartRegex = true;
  const braceStack: number[] = [];

  const checkLookbehind = (mode: 'code' | 'regex' | 'string'): void => {
    const token = source.slice(i, i + 4);
    if (token !== '(?<=' && token !== '(?<!') return;
    const backslashes = countPrecedingBackslashes(source, i);
    if (mode === 'regex' && backslashes % 2 === 1) return;
    if (mode === 'string' && backslashes % 4 === 2) return;
    hits.push({ line, token });
  };

  const scanTemplateText = (): void => {
    while (i < source.length) {
      const ch = source[i];
      if (ch === '\\') {
        const escaped = source[i + 1];
        if (escaped === '\r' && source[i + 2] === '\n') {
          line += 1;
          i += 3;
        } else if (escaped === '\n' || escaped === '\r') {
          line += 1;
          i += 2;
        } else {
          i += 2;
        }
        continue;
      }
      if (ch === '\r') {
        line += 1;
        i += source[i + 1] === '\n' ? 2 : 1;
        continue;
      }
      if (ch === '\n') {
        line += 1;
        i += 1;
        continue;
      }
      if (ch === '`') {
        i += 1;
        canStartRegex = false;
        return;
      }
      if (ch === '$' && source[i + 1] === '{') {
        braceStack.push(0);
        i += 2;
        canStartRegex = true;
        return;
      }
      checkLookbehind('string');
      i += 1;
    }
  };

  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];

    if (ch === '\r') {
      line += 1;
      i += next === '\n' ? 2 : 1;
      continue;
    }
    if (ch === '\n') {
      line += 1;
      i += 1;
      continue;
    }
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < source.length && source[i] !== '\n' && source[i] !== '\r') {
        i += 1;
      }
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < source.length) {
        if (source[i] === '*' && source[i + 1] === '/') {
          i += 2;
          break;
        }
        if (source[i] === '\r') {
          line += 1;
          i += source[i + 1] === '\n' ? 2 : 1;
          continue;
        }
        if (source[i] === '\n') {
          line += 1;
        }
        i += 1;
      }
      continue;
    }
    if (ch === '"' || (ch === "'" && !isLikelyContraction(source, i))) {
      const quote = ch;
      i += 1;
      while (i < source.length) {
        const sc = source[i];
        if (sc === '\\') {
          const escaped = source[i + 1];
          if (escaped === '\r' && source[i + 2] === '\n') {
            line += 1;
            i += 3;
          } else if (escaped === '\n' || escaped === '\r') {
            line += 1;
            i += 2;
          } else {
            i += 2;
          }
          continue;
        }
        if (sc === '\n' || sc === '\r') break;
        if (sc === quote) {
          i += 1;
          break;
        }
        checkLookbehind('string');
        i += 1;
      }
      canStartRegex = false;
      continue;
    }
    if (ch === '`') {
      i += 1;
      scanTemplateText();
      continue;
    }
    if (ch === '{' && braceStack.length > 0) {
      braceStack[braceStack.length - 1] += 1;
      canStartRegex = true;
      i += 1;
      continue;
    }
    if (ch === '}' && braceStack.length > 0) {
      if (braceStack[braceStack.length - 1] === 0) {
        braceStack.pop();
        i += 1;
        scanTemplateText();
        continue;
      }
      braceStack[braceStack.length - 1] -= 1;
      canStartRegex = false;
      i += 1;
      continue;
    }
    if (ch === '/' && canStartRegex) {
      i += 1;
      let inCharClass = false;
      while (i < source.length) {
        const rc = source[i];
        if (rc === '\n' || rc === '\r') break;
        if (rc === '\\') {
          if (source[i + 1] === '\n' || source[i + 1] === '\r') break;
          i += 2;
          continue;
        }
        if (rc === '[') {
          inCharClass = true;
          i += 1;
          continue;
        }
        if (rc === ']') {
          inCharClass = false;
          i += 1;
          continue;
        }
        if (rc === '/' && !inCharClass) {
          i += 1;
          break;
        }
        checkLookbehind('regex');
        i += 1;
      }
      canStartRegex = false;
      continue;
    }
    if (ch === ' ' || ch === '\t' || ch === '\f' || ch === '\v') {
      i += 1;
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      let end = i + 1;
      while (end < source.length && /[A-Za-z0-9_$]/.test(source[end])) {
        end += 1;
      }
      canStartRegex = REGEX_START_KEYWORDS.has(source.slice(i, end));
      i = end;
      continue;
    }
    if (/[0-9]/.test(ch)) {
      canStartRegex = false;
      i += 1;
      continue;
    }
    if (ch === '(') {
      checkLookbehind('code');
      canStartRegex = true;
      i += 1;
      continue;
    }
    if ('[{,;:=!?&|^~+-*%'.includes(ch)) {
      canStartRegex = true;
    } else if (ch === '>' && source[i - 1] === '=') {
      canStartRegex = true;
    } else if (')]}>.<'.includes(ch)) {
      canStartRegex = false;
    }
    i += 1;
  }

  return hits;
}

describe('Google Calendar one-tap template link helper', () => {
  it('formats all-day events as YYYYMMDD/YYYYMMDD(next day) including month, year, and leap boundaries', () => {
    assert.equal(formatGoogleCalendarDates({ date: '2026-05-01' }), '20260501/20260502');
    assert.equal(formatGoogleCalendarDates({ date: '2026-01-31' }), '20260131/20260201');
    assert.equal(formatGoogleCalendarDates({ date: '2026-12-31' }), '20261231/20270101');
    assert.equal(formatGoogleCalendarDates({ date: '2024-02-28' }), '20240228/20240229');
    assert.equal(formatGoogleCalendarDates({ date: '2024-02-29' }), '20240229/20240301');
    assert.equal(formatGoogleCalendarDates({ date: '2026-02-28' }), '20260228/20260301');
    assert.equal(
      formatGoogleCalendarDates({ startDate: '2026-05-01', endDate: '2026-05-03' }),
      '20260501/20260504'
    );
    assert.equal(formatGoogleCalendarDates({ date: '2026-02-30' }), '');
    assert.equal(formatGoogleCalendarDates({ date: 'invalid-date' }), '');
  });

  it('builds all-day Date objects from the local time zone calendar date instead of UTC', () => {
    // 2026-05-01 00:30 KST is 2026-04-30T15:30:00Z in UTC — must stay 2026-05-01 in Asia/Seoul
    assert.equal(
      formatGoogleCalendarDates({
        start: new Date('2026-05-01T00:30:00+09:00'),
        allDay: true,
      }),
      '20260501/20260502'
    );
    // Late evening in America/New_York is next calendar day in UTC — must stay 2026-05-01
    assert.equal(
      formatGoogleCalendarDates({
        start: new Date('2026-05-01T22:30:00-04:00'),
        allDay: true,
        timeZone: 'America/New_York',
      }),
      '20260501/20260502'
    );
    assert.equal(
      formatGoogleCalendarDates({
        start: new Date('2026-05-01T00:30:00+09:00'),
        end: new Date('2026-05-03T01:00:00+09:00'),
        allDay: true,
      }),
      '20260501/20260504'
    );
  });

  it('formats timed events into UTC YYYYMMDDTHHMMSSZ/…Z from Asia/Seoul and custom time zones', () => {
    // Daytime KST (UTC+9): 09:30–11:00 KST -> 00:30–02:00 UTC
    assert.equal(
      formatGoogleCalendarDates({ date: '2026-05-01', startTime: '09:30', endTime: '11:00' }),
      '20260501T003000Z/20260501T020000Z'
    );
    // Early morning KST crossing UTC midnight backward: 07:00–08:30 KST -> prev day 22:00–23:30 UTC
    assert.equal(
      formatGoogleCalendarDates({ date: '2026-05-01', startTime: '07:00', endTime: '08:30' }),
      '20260430T220000Z/20260430T233000Z'
    );
    // Default 60m duration when endTime is omitted
    assert.equal(
      formatGoogleCalendarDates({ date: '2026-05-01', startTime: '18:00' }),
      '20260501T090000Z/20260501T100000Z'
    );
    // Custom durationMinutes
    assert.equal(
      formatGoogleCalendarDates({ date: '2026-05-01', startTime: '18:00', durationMinutes: 90 }),
      '20260501T090000Z/20260501T103000Z'
    );
    // Late night KST crossing local midnight forward
    assert.equal(
      formatGoogleCalendarDates({ date: '2026-05-01', startTime: '23:30', endTime: '00:30' }),
      '20260501T143000Z/20260501T153000Z'
    );
    // Naive ISO datetimes default to Asia/Seoul
    assert.equal(
      formatGoogleCalendarDates({ start: '2026-05-01T14:00', end: '2026-05-01T15:30' }),
      '20260501T050000Z/20260501T063000Z'
    );
    // Explicit offset ISO datetimes
    assert.equal(
      formatGoogleCalendarDates({
        start: '2026-05-01T09:00:00+09:00',
        end: '2026-05-01T10:00:00+09:00',
      }),
      '20260501T000000Z/20260501T010000Z'
    );
    // Explicit non-KST time zone
    assert.equal(
      formatGoogleCalendarDates({
        date: '2026-05-01',
        startTime: '09:00',
        endTime: '10:00',
        timeZone: 'UTC',
      }),
      '20260501T090000Z/20260501T100000Z'
    );
  });

  it('respects endTime when combined with a datetime start and no separate date', () => {
    assert.equal(
      formatGoogleCalendarDates({ start: '2026-05-01T14:00', endTime: '16:30' }),
      '20260501T050000Z/20260501T073000Z'
    );
    assert.equal(
      formatGoogleCalendarDates({ start: '2026-05-01T23:30', endTime: '01:00' }),
      '20260501T143000Z/20260501T160000Z'
    );
    assert.equal(
      formatGoogleCalendarDates({ start: '2026-05-01T09:00:00-04:00', endTime: '11:30' }),
      '20260501T130000Z/20260501T153000Z'
    );
    assert.equal(
      formatGoogleCalendarDates({
        start: new Date('2026-04-30T22:00:00Z'),
        endTime: '08:30',
      }),
      '20260430T220000Z/20260430T233000Z'
    );
  });

  it('normalizes DST spring-forward gaps forward and skips invalid time zones', () => {
    // America/New_York spring-forward on 2026-03-08 (02:00 EST -> 03:00 EDT)
    assert.equal(
      formatGoogleCalendarDates({
        date: '2026-03-08',
        startTime: '02:30',
        timeZone: 'America/New_York',
      }),
      '20260308T073000Z/20260308T083000Z'
    );
    assert.equal(
      formatGoogleCalendarDates({
        date: '2026-03-08',
        startTime: '02:00',
        endTime: '04:00',
        timeZone: 'America/New_York',
      }),
      '20260308T070000Z/20260308T080000Z'
    );
    // Europe/Berlin spring-forward on 2026-03-29 (02:00 CET -> 03:00 CEST)
    assert.equal(
      formatGoogleCalendarDates({
        date: '2026-03-29',
        startTime: '02:30',
        timeZone: 'Europe/Berlin',
      }),
      '20260329T013000Z/20260329T023000Z'
    );
    // Normal span across the DST spring-forward boundary remains exact
    assert.equal(
      formatGoogleCalendarDates({
        date: '2026-03-08',
        startTime: '01:30',
        endTime: '03:30',
        timeZone: 'America/New_York',
      }),
      '20260308T063000Z/20260308T073000Z'
    );

    // Invalid time zones skip the link instead of silently falling back to KST
    assert.equal(
      formatGoogleCalendarDates({
        date: '2026-05-01',
        startTime: '09:00',
        timeZone: 'Invalid/Timezone',
      }),
      ''
    );
    assert.equal(
      formatGoogleCalendarDates({
        start: new Date('2026-05-01T00:30:00+09:00'),
        allDay: true,
        timeZone: 'Mars/Olympus',
      }),
      ''
    );
    assert.equal(
      buildGoogleCalendarUrl({
        title: '오피스 미팅 룩',
        date: '2026-05-01',
        startTime: '09:00',
        timeZone: 'Invalid/Timezone',
      }),
      ''
    );
  });

  it('encodes Korean text and special characters safely via URLSearchParams', () => {
    const url = buildGoogleCalendarUrl({
      title: '봄 갤러리 & 브런치 코디',
      date: '2026-05-10',
      itemNames: ['캐시미어 크루넥 니트', '와이드 울 슬랙스', '블랙 레더 로퍼'],
      weatherSummary: '맑음',
      location: '성수동 전시관 #1',
    });

    assert.ok(url.startsWith(`${GOOGLE_CALENDAR_TEMPLATE_BASE_URL}?`));
    assert.equal(/^[\x20-\x7E]+$/.test(url), true, 'Generated URL must be ASCII-encoded');

    const parsed = new URL(url);
    assert.equal(parsed.searchParams.get('action'), 'TEMPLATE');
    assert.equal(parsed.searchParams.get('text'), '봄 갤러리 & 브런치 코디');
    assert.equal(parsed.searchParams.get('dates'), '20260510/20260511');
    assert.equal(
      parsed.searchParams.get('details'),
      '캐시미어 크루넥 니트, 와이드 울 슬랙스, 블랙 레더 로퍼\n맑음'
    );
    assert.equal(parsed.searchParams.get('location'), '성수동 전시관 #1');
  });

  it('truncates long details cleanly to <= 1000 characters', () => {
    const longItemNames = Array.from({ length: 80 }, (_, idx) => `미니멀 캐시미어 아우터 아이템 ${idx + 1}`);
    const url = buildGoogleCalendarUrl({
      title: '긴 코디 목록',
      date: '2026-05-11',
      itemNames: longItemNames,
    });

    const details = new URL(url).searchParams.get('details') || '';
    assert.ok(details.length > 0);
    assert.ok(
      details.length <= GOOGLE_CALENDAR_MAX_DETAILS_LENGTH,
      `Expected details length <= ${GOOGLE_CALENDAR_MAX_DETAILS_LENGTH}, got ${details.length}`
    );
    assert.ok(details.endsWith('…'));
    assert.equal(sanitizeCalendarDetails('짧은 코디 설명'), '짧은 코디 설명');
  });

  it('never includes personal data fields or embedded email, phone, address, or body measurements', () => {
    const payloadWithPersonalData = {
      title: '오피스 미팅 룩',
      date: '2026-05-12',
      items: [
        {
          name: '네이비 울 블레이저',
          owner_display_name: '김민수',
          official_measurements: { chest: 102, waist: 84 },
        },
        {
          name: '카키 2026 트렌치 코트',
          email: 'item-owner@example.com',
        },
        {
          name: '-5°C 캐시미어 니트',
        },
      ],
      details: [
        '이메일: member@example.com',
        '연락처: 010-9876-5432 / 415-555-0199',
        'phone: +14155550199',
        'tel:+442079460958',
        '서울특별시 강남구 테헤란로 152 101호',
        '123 Main Street, Apt 4B',
        '키 178cm, 몸무게 71kg',
        'height: 178cm, waist: 80cm, 175cm / 68kg',
      ].join('\n'),
      note: '김민수 대표님과 비공개 점심 약속',
      email: 'secret@example.com',
      phone: '010-1111-2222',
      address: '서울시 서초구 반포대로 45',
      heightCm: 181,
      weightKg: 74,
      bodyMeasurements: { chest: 99, waist: 81, hip: 96 },
    };

    const url = buildGoogleCalendarUrl(payloadWithPersonalData);
    const decodedDetails = new URL(url).searchParams.get('details') || '';

    assert.ok(decodedDetails.includes('네이비 울 블레이저'));
    assert.ok(decodedDetails.includes('카키 2026 트렌치 코트'));
    assert.ok(decodedDetails.includes('-5°C 캐시미어 니트'));

    for (const forbidden of [
      '김민수',
      '비공개 점심 약속',
      'item-owner@example.com',
      'member@example.com',
      'secret@example.com',
      '010-9876-5432',
      '010-1111-2222',
      '415-555-0199',
      '+14155550199',
      '+442079460958',
      '테헤란로',
      '반포대로',
      'Main Street',
      '178cm',
      '71kg',
      '80cm',
      '68kg',
      '181',
      '74',
    ]) {
      assert.equal(url.includes(forbidden), false, `URL leaked personal data: ${forbidden}`);
      assert.equal(
        decodedDetails.includes(forbidden),
        false,
        `Details leaked personal data: ${forbidden}`
      );
    }

    assert.equal(
      sanitizeCalendarDetails('phone: +14155550199\ntel:+442079460958\n연락처: +81312345678\n+5°C 봄 산책'),
      '+5°C 봄 산책'
    );
  });

  it('selects the best primary calendar entry without mutating logs', () => {
    const logs = [
      { id: 1, worn_date: '2026-05-01', status: 'worn' },
      { id: 2, worn_date: '2026-05-20', status: 'planned' },
      { id: 3, worn_date: '2026-05-10', status: 'planned' },
    ];
    const snapshot = logs.map((l) => l.id);

    assert.equal(
      selectPrimaryCalendarEntry(logs, { preferredEntryId: 1, selectedDate: '2026-05-20' })?.id,
      1
    );
    assert.equal(
      selectPrimaryCalendarEntry(logs, { selectedDate: '2026-05-20', todayStr: '2026-05-05' })?.id,
      2
    );
    assert.equal(
      selectPrimaryCalendarEntry(logs, { selectedDate: '2026-05-05', todayStr: '2026-05-05' })?.id,
      3
    );
    assert.deepEqual(
      logs.map((l) => l.id),
      snapshot
    );
    assert.equal(selectPrimaryCalendarEntry([]), null);
  });

  it('builds a minimal payload with only fixed title and dates when outfit details are omitted', () => {
    for (const fixedTitle of ['iNVTRY 코디', 'iNVTRY outfit']) {
      const url = buildGoogleCalendarUrl({
        title: fixedTitle,
        date: '2026-05-15',
      });
      const parsed = new URL(url);
      assert.deepEqual(Array.from(parsed.searchParams.keys()), ['action', 'text', 'dates']);
      assert.equal(parsed.searchParams.get('action'), 'TEMPLATE');
      assert.equal(parsed.searchParams.get('text'), fixedTitle);
      assert.equal(parsed.searchParams.get('dates'), '20260515/20260516');
      assert.equal(parsed.searchParams.get('details'), null);
      assert.equal(parsed.searchParams.get('location'), null);
    }
  });

  it('wires the Google Calendar button next to the .ics button with fail-closed gating, no free-text notes, and KO/EN labels', () => {
    const calSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/components/CalendarView.jsx'), 'utf8');
    assert.match(calSrc, /buildGoogleCalendarUrl/);
    assert.match(calSrc, /<button\b[^>]*data-calendar-google-link="true"/);
    assert.doesNotMatch(calSrc, /<a\b[^>]*data-calendar-google-link="true"/);
    assert.doesNotMatch(calSrc, /href=\{googleCalendarUrl\}/);
    assert.doesNotMatch(calSrc, /!onRequestPremiumFeature\s*\|\|/);
    assert.match(calSrc, /window\.open\(url,\s*'_blank',\s*'noopener,noreferrer'\)/);
    assert.match(calSrc, /hasPremiumFeatureAccess\(user\)/);
    assert.match(calSrc, /onRequestPremiumFeature\('calendar_export'/);
    assert.match(calSrc, /Google 캘린더에 추가/);
    assert.match(calSrc, /Add to Google Calendar/);
    assert.match(calSrc, /useState\(false\)/);
    assert.match(calSrc, /data-calendar-google-details-toggle="true"/);
    assert.match(calSrc, /코디 정보 포함/);
    assert.match(calSrc, /Include outfit details/);
    // 좁은 폰에서 로고 밑에 깔리지 않도록 내보내기 줄은 윗줄(header) 밖에 있어야 합니다.
    assert.match(calSrc, /<\/header>[\s\S]*data-calendar-export-row="true"[\s\S]*data-calendar-google-details-toggle="true"/);

    const builderMatch = calSrc.match(
      /const buildPrimaryGoogleCalendarUrl = \(\) => \{[\s\S]*?\n  \};/
    );
    assert.ok(builderMatch, 'Expected buildPrimaryGoogleCalendarUrl helper in CalendarView.jsx');
    assert.doesNotMatch(builderMatch[0], /localizeCalendarNote|\.note\b|\bnote:/);
    assert.match(builderMatch[0], /iNVTRY 코디/);
    assert.match(builderMatch[0], /iNVTRY outfit/);
    assert.match(builderMatch[0], /if \(!includeGoogleCalendarDetails\)/);

    const clickHandlerMatch = calSrc.match(
      /const handleGoogleCalendarClick = \(\) => \{[\s\S]*?\n  \};/
    );
    assert.ok(clickHandlerMatch, 'Expected handleGoogleCalendarClick handler in CalendarView.jsx');
    assert.match(clickHandlerMatch[0], /guardUserPermission\(user,\s*'btn:calendar:export_ics'\)/);
    assert.match(clickHandlerMatch[0], /if \(!hasPremiumFeatureAccess\(user\)\)/);
    assert.match(clickHandlerMatch[0], /onRequestPremiumFeature\('calendar_export'\)/);
    assert.doesNotMatch(clickHandlerMatch[0], /onRequestPremiumFeature\('calendar_export',/);
    assert.match(clickHandlerMatch[0], /window\.open\(url,\s*'_blank',\s*'noopener,noreferrer'\)/);
    assert.doesNotMatch(calSrc, /const openGoogleCalendar\b/);
  });

  it('masks adjacent international phone numbers and body measurements without losing boundary rules', () => {
    // Adjacent phone numbers
    assert.equal(sanitizeCalendarDetails('+14155550199 +442079460958'), '');
    assert.equal(sanitizeCalendarDetails('+14155550199,+442079460958'), '');
    assert.equal(sanitizeCalendarDetails('+14155550199/+442079460958'), '');
    assert.equal(sanitizeCalendarDetails('+14155550199+442079460958'), '');
    assert.equal(sanitizeCalendarDetails('phone: +14155550199, tel: +442079460958'), '');
    assert.equal(sanitizeCalendarDetails('전화:+14155550199,연락처:+442079460958'), '');
    assert.equal(sanitizeCalendarDetails('a,+14155550199,+442079460958,b'), 'a, b');

    // Adjacent Korean body measurements
    assert.equal(sanitizeCalendarDetails('키 170cm 몸무게 60kg'), '');
    assert.equal(sanitizeCalendarDetails('키170 체중60'), '');
    assert.equal(sanitizeCalendarDetails('키170체중60'), '');
    assert.equal(sanitizeCalendarDetails('키170,체중60'), '');
    assert.equal(sanitizeCalendarDetails('코디 키 170cm 몸무게 60kg 메모'), '코디 메모');
    assert.equal(sanitizeCalendarDetails('허리둘레 32인치키 170'), '');
    assert.equal(sanitizeCalendarDetails('허리둘레 32인치카키 170'), '카키 170');

    // Garment color words containing "키" stay intact
    assert.equal(sanitizeCalendarDetails('카키 170'), '카키 170');
    assert.equal(sanitizeCalendarDetails('카키 170 트렌치 코트'), '카키 170 트렌치 코트');
    assert.equal(sanitizeCalendarDetails('카키 170cm'), '카키 170cm');
    assert.equal(sanitizeCalendarDetails('카키 170, 키 178cm'), '카키 170');

    // Phone numbers right after a letter or digit keep the same boundary behavior as before
    assert.equal(sanitizeCalendarDetails('a+14155550199'), 'a+14155550199');
    assert.equal(sanitizeCalendarDetails('Z+14155550199'), 'Z+14155550199');
    assert.equal(sanitizeCalendarDetails('0+14155550199'), '0+14155550199');
    assert.equal(sanitizeCalendarDetails('9+442079460958'), '9+442079460958');
    assert.equal(sanitizeCalendarDetails('phone+14155550199'), 'phone+14155550199');
    assert.equal(sanitizeCalendarDetails('xphone:+14155550199 ok'), 'xphone: ok');
    assert.equal(sanitizeCalendarDetails('x전화번호+14155550199'), 'x');
    assert.equal(sanitizeCalendarDetails('김+14155550199'), '김');

    // Numbers (and optional labels) at the start of the text
    assert.equal(sanitizeCalendarDetails('+14155550199'), '');
    assert.equal(sanitizeCalendarDetails('+44 20 7946 0958 봄 코디'), '봄 코디');
    assert.equal(sanitizeCalendarDetails('+14155550199\n봄 코디'), '봄 코디');
    assert.equal(sanitizeCalendarDetails('phone:+14155550199'), '');
    assert.equal(sanitizeCalendarDetails('tel: +44 20 7946 0958'), '');
    assert.equal(sanitizeCalendarDetails('mobile +14155550199'), '');
    assert.equal(sanitizeCalendarDetails('연락처:+81312345678'), '');
    assert.equal(sanitizeCalendarDetails('전화번호+14155550199'), '');
    assert.equal(sanitizeCalendarDetails('키 170'), '');
    assert.equal(sanitizeCalendarDetails('키170 봄 코디'), '봄 코디');
    assert.equal(sanitizeCalendarDetails('170'), '170');
  });

  it('has no regex lookbehind outside comments in src/ (unsupported in Safari before 16.4)', () => {
    assert.deepEqual(
      findLookbehindLocations('const r = /(?<name>a)/; // (?<=b)\n/* (?<!c) */'),
      []
    );
    assert.deepEqual(
      findLookbehindLocations('const r = /\\(?<=a)/; const s = "\\\\(?<!b)";'),
      []
    );
    assert.deepEqual(
      findLookbehindLocations('const r = (x) => /\\(?<!a)/;'),
      []
    );
    assert.deepEqual(
      findLookbehindLocations("<div>Don't {/* (?<!a) */}</div>"),
      []
    );
    assert.deepEqual(
      findLookbehindLocations('const r = /(?<=a)b/;\nconst s = /(?<!c)d/;'),
      [
        { line: 1, token: '(?<=' },
        { line: 2, token: '(?<!' },
      ]
    );
    assert.deepEqual(
      findLookbehindLocations('const r = new RegExp("(?<!a)b");\nconst s = `(?<=c)d`;'),
      [
        { line: 1, token: '(?<!' },
        { line: 2, token: '(?<=' },
      ]
    );

    const srcDir = path.join(REPO_ROOT, 'src');
    const sourceFiles = collectSourceFiles(srcDir);
    assert.ok(sourceFiles.length > 0, 'Expected source files under src/');

    const violations: string[] = [];
    for (const filePath of sourceFiles) {
      const content = fs.readFileSync(filePath, 'utf8');
      const hits = findLookbehindLocations(content);
      if (hits.length > 0) {
        const relPath = path.relative(REPO_ROOT, filePath).replace(/\\/g, '/');
        for (const hit of hits) {
          violations.push(`${relPath}:${hit.line} (${hit.token})`);
        }
      }
    }

    assert.deepEqual(
      violations,
      [],
      [
        'Regex lookbehind is not supported in Safari before 16.4 (fails to parse on iOS 15.0+):',
        ...violations,
      ].join('\n')
    );
  });
});

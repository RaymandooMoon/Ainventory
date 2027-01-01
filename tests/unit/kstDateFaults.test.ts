import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import { formatVisionQuotaExceededPayload } from '../../server/aiQuotaService.js';
import { formatKstClock, formatKstDateTime } from '../../src/shared/kstDateTime.js';
import {
  VISION_QUOTA_EXCEEDED_CODE,
  getVisionQuotaExceededMessage,
} from '../../src/utils/visionQuotaNotice.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

const BOUNDARY_CASES = [
  {
    label: '2026-12-31 23:59 KST',
    iso: '2026-12-31T14:59:00.000Z',
    expectedDateTime: '2026-12-31 23:59 KST',
    koDateRe: /2026\.\s*12\.\s*31\./,
    koTimeRe: /오후\s*11:59\s*KST/,
    enDateRe: /Dec\s+31,\s*2026/,
    enTimeRe: /11:59\s+PM\s+KST/,
  },
  {
    label: '2027-01-01 00:00 KST',
    iso: '2026-12-31T15:00:00.000Z',
    expectedDateTime: '2027-01-01 00:00 KST',
    koDateRe: /2027\.\s*1\.\s*1\./,
    koTimeRe: /오전\s*12:00\s*KST/,
    enDateRe: /Jan\s+1,\s*2027/,
    enTimeRe: /12:00\s+AM\s+KST/,
  },
  {
    label: '2027-01-01 08:59 KST',
    iso: '2026-12-31T23:59:00.000Z',
    expectedDateTime: '2027-01-01 08:59 KST',
    koDateRe: /2027\.\s*1\.\s*1\./,
    koTimeRe: /오전\s*0?8:59\s*KST/,
    enDateRe: /Jan\s+1,\s*2027/,
    enTimeRe: /0?8:59\s+AM\s+KST/,
  },
  {
    label: '2027-01-01 09:00 KST',
    iso: '2027-01-01T00:00:00.000Z',
    expectedDateTime: '2027-01-01 09:00 KST',
    koDateRe: /2027\.\s*1\.\s*1\./,
    koTimeRe: /오전\s*0?9:00\s*KST/,
    enDateRe: /Jan\s+1,\s*2027/,
    enTimeRe: /0?9:00\s+AM\s+KST/,
  },
] as const;

describe('KST date-time formatting across year boundary', () => {
  it('formats Pro expiry timestamps as KST date and time with year', () => {
    for (const tc of BOUNDARY_CASES) {
      assert.equal(formatKstDateTime(tc.iso), tc.expectedDateTime, tc.label);
    }
    assert.equal(formatKstDateTime(undefined), '');
    assert.equal(formatKstDateTime(null), '');
    assert.equal(formatKstDateTime(''), '');
    assert.equal(formatKstDateTime('   '), '');
    assert.equal(formatKstDateTime('invalid-date'), '');
  });

  it('formats KST clock labels with year and KST suffix in Korean and English', () => {
    for (const tc of BOUNDARY_CASES) {
      const ko = formatKstClock(tc.iso, 'ko');
      const en = formatKstClock(tc.iso, 'en');
      assert.match(ko, tc.koDateRe, `ko date for ${tc.label}: ${ko}`);
      assert.match(ko, tc.koTimeRe, `ko time for ${tc.label}: ${ko}`);
      assert.match(en, tc.enDateRe, `en date for ${tc.label}: ${en}`);
      assert.match(en, tc.enTimeRe, `en time for ${tc.label}: ${en}`);
    }
    assert.equal(formatKstClock(undefined, 'ko'), '');
    assert.equal(formatKstClock(null, 'en'), '');
    assert.equal(formatKstClock('', 'ko'), '');
    assert.equal(formatKstClock('invalid-date', 'en'), '');
  });

  it('returns identical KST output regardless of process TZ', () => {
    const moduleUrl = pathToFileURL(path.join(REPO_ROOT, 'src/shared/kstDateTime.js')).href;
    const script = `
      const mod = await import(process.env.TARGET_MODULE_URL);
      const isos = JSON.parse(process.env.TEST_ISOS);
      const rows = isos.map((iso) => ({
        dt: mod.formatKstDateTime(iso),
        ko: mod.formatKstClock(iso, 'ko'),
        en: mod.formatKstClock(iso, 'en'),
      }));
      console.log(JSON.stringify(rows));
    `;
    const isosJson = JSON.stringify(BOUNDARY_CASES.map((tc) => tc.iso));

    for (const tz of ['UTC', 'America/New_York', 'Asia/Seoul']) {
      const raw = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
        env: { ...process.env, TZ: tz, TARGET_MODULE_URL: moduleUrl, TEST_ISOS: isosJson },
        encoding: 'utf8',
      });
      const rows = JSON.parse(raw) as Array<{ dt: string; ko: string; en: string }>;
      assert.equal(rows.length, BOUNDARY_CASES.length);
      for (let i = 0; i < BOUNDARY_CASES.length; i += 1) {
        const tc = BOUNDARY_CASES[i];
        const row = rows[i];
        assert.equal(row.dt, tc.expectedDateTime, `${tz} dt for ${tc.label}`);
        assert.match(row.ko, tc.koDateRe, `${tz} ko date for ${tc.label}: ${row.ko}`);
        assert.match(row.ko, tc.koTimeRe, `${tz} ko time for ${tc.label}: ${row.ko}`);
        assert.match(row.en, tc.enDateRe, `${tz} en date for ${tc.label}: ${row.en}`);
        assert.match(row.en, tc.enTimeRe, `${tz} en time for ${tc.label}: ${row.en}`);
      }
    }
  });

  it('includes year and KST time in server quota exceeded notices', () => {
    for (const tc of BOUNDARY_CASES) {
      const payload = formatVisionQuotaExceededPayload(
        { limit: 15, used: 15, remaining: 0, period: 'daily', tier: 'free', resetAtIso: tc.iso },
        'ko'
      );
      assert.match(payload.message, tc.koDateRe, `server ko date for ${tc.label}: ${payload.message}`);
      assert.match(payload.message, tc.koTimeRe, `server ko time for ${tc.label}: ${payload.message}`);
      assert.match(payload.messageEn, tc.enDateRe, `server en date for ${tc.label}: ${payload.messageEn}`);
      assert.match(payload.messageEn, tc.enTimeRe, `server en time for ${tc.label}: ${payload.messageEn}`);
    }

    const noReset = formatVisionQuotaExceededPayload(
      { limit: 15, used: 15, remaining: 0, period: 'daily', tier: 'free', resetAtIso: null },
      'ko'
    );
    assert.doesNotMatch(noReset.message, /KST/);
    assert.doesNotMatch(noReset.messageEn, /KST/);
  });

  it('includes year and KST time in client quota fallback notices', () => {
    for (const tc of BOUNDARY_CASES) {
      const err = {
        status: 429,
        data: {
          code: VISION_QUOTA_EXCEEDED_CODE,
          limit: 300,
          period: 'monthly',
          resetAtIso: tc.iso,
        },
      };
      const ko = getVisionQuotaExceededMessage(err, 'ko');
      const en = getVisionQuotaExceededMessage(err, 'en');
      assert.match(ko, tc.koDateRe, `client ko date for ${tc.label}: ${ko}`);
      assert.match(ko, tc.koTimeRe, `client ko time for ${tc.label}: ${ko}`);
      assert.match(en, tc.enDateRe, `client en date for ${tc.label}: ${en}`);
      assert.match(en, tc.enTimeRe, `client en time for ${tc.label}: ${en}`);
    }
  });

  it('wires ProSubscriptionModal expiry and reset labels to shared KST formatters', () => {
    const src = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/ProSubscriptionModal.tsx'),
      'utf8'
    );
    assert.match(
      src,
      /import\s+\{\s*formatKstClock,\s*formatKstDateTime\s*\}\s+from\s+'\.\.\/shared\/kstDateTime\.js';/
    );
    assert.equal(src.includes('.slice(0, 10)'), false);
    assert.equal(src.includes('new Intl.DateTimeFormat('), false);
    assert.match(src, /const graceEnd = formatKstDateTime\(res\?\.subscription\?\.expiresAt\);/);
    assert.match(
      src,
      /const cancelGraceEnd = formatKstDateTime\(billingStatus\?\.subscription\?\.expiresAt\);/
    );
    assert.match(src, /formatKstClock\(vtonQuota\.resetAtIso,\s*lang\)/);
    assert.match(src, /formatKstClock\(visionQuota\.resetAtIso,\s*lang\)/);
    assert.match(src, /해지 예약됨 \(\$\{cancelGraceEnd\}까지 이용 가능\)/);
    assert.match(src, /Cancellation Scheduled \(Active through \$\{cancelGraceEnd\}\)/);
  });
});

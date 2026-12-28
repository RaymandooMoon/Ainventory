import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { buildExpectedFromStoredLog } from '../../src/services/calendarLogExpect.ts';

describe('calendar log expect builder and CalendarView delete guard', () => {
  it('builds expect from a full server row with temp_c 0 and null while dropping extra keys', () => {
    const baseRow = {
      id: 42,
      closet_owner: 'closet_u1',
      worn_date: '2026-12-20',
      status: 'worn',
      item_ids: [10, '20'],
      items: [{ id: 10, name: '셔츠' }],
      outfit_id: null,
      hidden_outfit: true,
      hidden_item_count: 2,
      change_mark: 'x',
      counted_wears: '[{"g":10,"d":"2026-12-20"}]',
      note: '출근룩',
      weather_summary: '맑음',
      temp_c: 0,
      created_at: '2026-12-20 08:00:00',
    };

    assert.deepEqual(buildExpectedFromStoredLog(baseRow), {
      worn_date: '2026-12-20',
      status: 'worn',
      item_ids: [10, 20],
      outfit_id: null,
      hidden_item_count: 2,
      change_mark: 'x',
      note: '출근룩',
      weather_summary: '맑음',
      temp_c: 0,
    });

    assert.deepEqual(buildExpectedFromStoredLog({ ...baseRow, temp_c: null }), {
      worn_date: '2026-12-20',
      status: 'worn',
      item_ids: [10, 20],
      outfit_id: null,
      hidden_item_count: 2,
      change_mark: 'x',
      note: '출근룩',
      weather_summary: '맑음',
      temp_c: null,
    });
  });

  it('defaults hidden_item_count to 0 and change_mark to empty string for old cached rows', () => {
    const oldRow = {
      id: 7,
      worn_date: '2026-11-01',
      status: 'planned',
      item_ids: [3],
      outfit_id: '',
      note: '이전 기록',
      weather_summary: '',
      temp_c: '',
    };

    assert.deepEqual(buildExpectedFromStoredLog(oldRow), {
      worn_date: '2026-11-01',
      status: 'planned',
      item_ids: [3],
      outfit_id: null,
      hidden_item_count: 0,
      change_mark: '',
      note: '이전 기록',
      weather_summary: '',
      temp_c: null,
    });

    for (const badCount of [0, -1, 1.5, null, undefined]) {
      assert.equal(
        buildExpectedFromStoredLog({ ...oldRow, hidden_item_count: badCount }).hidden_item_count,
        0
      );
    }
  });

  it('sends expect on CalendarView delete and handles LOG_CHANGED', () => {
    const repoRoot = path.resolve(import.meta.dirname, '..', '..');
    const calendarSrc = fs.readFileSync(
      path.join(repoRoot, 'src/components/CalendarView.jsx'),
      'utf8'
    );

    assert.match(
      calendarSrc,
      /import \{ buildExpectedFromStoredLog \} from '\.\.\/services\/calendarLogExpect\.ts';/
    );
    const start = calendarSrc.indexOf('const handleDeleteDrawerEntry = async (logId) => {');
    const end = calendarSrc.indexOf('const handleExportIcs = async () => {', start);
    assert.ok(start > 0 && end > start);
    const fnSrc = calendarSrc.slice(start, end);

    assert.match(fnSrc, /logsRef\.current\.find\(/);
    assert.match(fnSrc, /apiFetch\(`\/calendar\/\$\{logId\}`,\s*\{[\s\S]*method:\s*'DELETE'/);
    assert.match(fnSrc, /body:\s*JSON\.stringify\(\{\s*expect:\s*buildExpectedFromStoredLog\(storedRow\)\s*\}\)/);
    assert.match(fnSrc, /err instanceof ApiError && err\.status === 409 && err\.data\?\.error === 'LOG_CHANGED'/);
    // The comparison is left out only when the app knows it is offline, and there is one request.
    assert.match(
      fnSrc,
      /const comparable = Number\(logId\) > 0 && !isEffectivelyOffline\(\);\s*if \(comparable && !storedRow\) \{\s*throw/
    );
    assert.match(fnSrc, /\.\.\.\(comparable/);
    assert.match(fnSrc, /지워졌는지 확인하지 못했어요\./);
    assert.equal(fnSrc.split("method: 'DELETE'").length - 1, 1);
    assert.match(fnSrc, /triggerHaptic\('warning'\)/);
    assert.match(fnSrc, /await reloadCalendar\(\)/);
    assert.match(fnSrc, /다른 곳에서 이 기록이 바뀌었어요\. 바뀐 내용을 확인하고 다시 지워 주세요\./);
    assert.match(fnSrc, /This entry was changed somewhere else\. Check it and delete it again\./);
    assert.match(fnSrc, /setDrawerOpen\(false\)/);
  });
});

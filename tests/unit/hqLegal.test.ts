// [UPM-HQ-05] Mooncrew legal pages published as-is for the beta (decision D12)
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { parseLegalMarkdown, fillLegalText, pickLegalLang } from '../../src/hq/legal/legalMarkdown.ts';
import { LEGAL_EDITIONS, PRIVACY_EDITIONS, resolveLegalVersion } from '../../src/hq/legal/legalVersion.ts';
import type { LegalEdition } from '../../src/hq/legal/legalVersion.ts';
import { HQ_FALLBACK_RETENTION_DAYS, HQ_WORK_LOG_RETENTION_DAYS } from '../../server/hq/hqRetention.js';
import { HQ_ADMIN_KEY_AGE_FROM, HQ_POLICY_FROM, HQ_RETENTION_TERMS_FROM, isNewHqPolicyInForce } from '../../src/shared/hqPolicyDate.js';
import { ACCOUNT_COPY } from '../../src/hq/account/accountCopy.ts';
import { ADMIN_KEY_NOTICE, POLICY_NOTICE_COPY, RETENTION_NOTICE } from '../../src/hq/connect/policyNoticeCopy.ts';
import { resolveHqView } from '../../src/hq/hqView.ts';

describe('parseLegalMarkdown', () => {
  it('turns headings, notes, lists, tables and paragraphs into blocks', () => {
    const md = [
      '# Title (beta)',
      '',
      '> A note. See [README.md](README.md)',
      '',
      'First line',
      'same paragraph.',
      '',
      '## 1. Data',
      '',
      '| A | B |',
      '|---|---|',
      '| x | y |',
      '',
      '- one',
      '- two',
    ].join('\n');
    assert.deepEqual(parseLegalMarkdown(md, 'en'), [
      { kind: 'h1', text: 'Title (beta)' },
      { kind: 'note', text: 'A note. See README.md' },
      { kind: 'p', text: 'First line same paragraph.' },
      { kind: 'h2', text: '1. Data' },
      { kind: 'table', head: ['A', 'B'], rows: [['x', 'y']] },
      { kind: 'list', items: ['one', 'two'] },
    ]);
  });

  it('shows unfilled placeholders as "to be confirmed" and drops markdown emphasis', () => {
    assert.equal(fillLegalText('Effective: {{시행일}} by **{{운영자}}**', 'ko'), 'Effective: (확정 전) by (확정 전)');
    assert.equal(fillLegalText('Operator: {{OPERATOR}} `code`', 'en'), 'Operator: (to be confirmed) code');
  });

  it('parses every published document with a title and no raw placeholders', () => {
    const names = ['PRIVACY_POLICY.ko', 'PRIVACY_POLICY.en', 'TERMS_OF_SERVICE.ko', 'TERMS_OF_SERVICE.en'];
    for (const name of [...names, ...names.map((n) => `2027-01-04/${n}`), ...names.map((n) => `2027-01-27/${n}`)]) {
      const lang = name.endsWith('.ko') ? 'ko' : 'en';
      const blocks = parseLegalMarkdown(readFileSync(`docs/legal/hq/${name}.md`, 'utf8'), lang);
      assert.equal(blocks[0].kind, 'h1', name);
      assert.match(JSON.stringify(blocks), /Mooncrew/, name);
      assert.doesNotMatch(JSON.stringify(blocks), /\{\{|\]\(/, name);
      assert.doesNotMatch(JSON.stringify(blocks), /결정 D\d|decision D\d/i, `${name} shows an internal code`);
    }
  });

  it('states the beta appearance re-pick limit as once per workspace in English and Korean', () => {
    const en = readFileSync('docs/legal/hq/TERMS_OF_SERVICE.en.md', 'utf8');
    const ko = readFileSync('docs/legal/hq/TERMS_OF_SERVICE.ko.md', 'utf8');
    assert.match(en, /one chance per workspace to re-pick an AI's look/);
    assert.doesNotMatch(en, /re-pick each AI's look/i);
    assert.match(ko, /워크스페이스당 AI 외형 다시 고르기 1회/);
  });
});

describe('pickLegalLang', () => {
  it('lets ?lang override the browser language', () => {
    assert.equal(pickLegalLang('?view=terms&lang=ko', 'en-US'), 'ko');
    assert.equal(pickLegalLang('?view=terms&lang=xx', 'ko-KR'), 'ko');
    assert.equal(pickLegalLang('', 'en-GB'), 'en');
  });
});

describe('resolveHqView legal pages', () => {
  it('opens privacy and terms without any build flag', () => {
    assert.equal(resolveHqView('?view=privacy', undefined), 'privacy');
    assert.equal(resolveHqView('?view=terms', ''), 'terms');
    assert.equal(resolveHqView('?view=charm', undefined), 'connect');
  });

  it('uses only defined connect tokens in legal.css instead of undefined --hq-* variables', () => {
    const legalCss = readFileSync('src/hq/legal/legal.css', 'utf8');
    const connectCss = readFileSync('src/hq/connect/connect.css', 'utf8');
    assert.doesNotMatch(legalCss, /--hq-/);
    for (const [, name] of legalCss.matchAll(/var\((--[a-z0-9-]+)\)/g)) {
      assert.match(connectCss, new RegExp(`${name}:`), name);
    }
  });
});

it('lists web traffic as the Cloudflare service in both new policies', () => {
  for (const lang of ['ko', 'en'] as const) {
    const blocks = parseLegalMarkdown(readFileSync(`docs/legal/hq/2027-01-04/PRIVACY_POLICY.${lang}.md`, 'utf8'), lang);
    const row = blocks.flatMap(b => b.kind === 'table' ? b.rows : []).find(r => r[0] === 'Cloudflare, Inc.');
    assert.equal(row?.[1], lang === 'ko' ? '웹 트래픽 전달' : 'Routing website traffic');
  }
});

it('sets 14 for sign-up and 16 for admin keys in both next policies, terms and notices', () => {
  for (const lang of ['ko', 'en'] as const) {
    const ko = lang === 'ko';
    const blocks = (name: string) => parseLegalMarkdown(readFileSync(`docs/legal/hq/2027-01-04/${name}.${lang}.md`, 'utf8'), lang);
    const policy = blocks('PRIVACY_POLICY');
    const tables = policy.filter(b => b.kind === 'table');
    const date = ko ? /2027년 1월 27일/ : /27 January 2027/;
    const rule = ko
      ? /2027년 1월 27일\(한국 시간\)부터 OpenAI 또는 Anthropic 관리자 키를 등록하거나 교체하려면 만 16세.*사무실 소유자/
      : /From 27 January 2027 \(KST\), you must be at least 16 to add or replace an OpenAI or Anthropic admin key.*office owners/;
    const paragraph = policy.find(b => b.kind === 'p' && rule.test(b.text));
    assert.ok(paragraph?.kind === 'p');
    assert.match(paragraph.text, ko ? /만 14세.*가입/ : /at least 14 to sign up/);
    assert.doesNotMatch(JSON.stringify(policy), /아직 확인하고|still checking/);
    for (const table of tables.slice(0, 2)) {
      assert.ok(table.rows.some(row => (ko ? /16세.*시각/ : /time.*16/i).test(row[0]) && date.test(row[0])));
    }
    assert.ok(blocks('TERMS_OF_SERVICE').some(b => b.kind === 'list' && b.items.some(item => rule.test(item))));
    assert.ok(tables[1].rows.some(row => row[1].includes(ko ? '다른 사람 사무실' : 'someone else’s office') && date.test(row[1])));
    assert.match(ACCOUNT_COPY[lang].goesNote, date);
    assert.equal(ADMIN_KEY_NOTICE[lang].changes.length, 4);
    assert.match(ADMIN_KEY_NOTICE[lang].changes[0], rule);
    assert.match(ADMIN_KEY_NOTICE[lang].changes[2], ko ? /계정과 키를 잇는 기록이 없어/ : /we keep no lasting record of who added it/);
    assert.match(ADMIN_KEY_NOTICE[lang].changes[3], date);
    for (const line of ADMIN_KEY_NOTICE[lang].changes) {
      assert.ok(POLICY_NOTICE_COPY[lang].changes.includes(line));
    }
  }
});

it('names the operator and leaves only the address and the court open', () => {
  const read = (name: string) => readFileSync(new URL(`../../docs/legal/hq/2027-01-04/${name}`, import.meta.url), 'utf8');
  const open = ['PRIVACY_POLICY.ko.md', 'PRIVACY_POLICY.en.md', 'TERMS_OF_SERVICE.ko.md', 'TERMS_OF_SERVICE.en.md'].map((name) => {
    const text = read(name);
    assert.match(text, /Raymond Moon/);
    assert.match(text, /시행일: 2027년 1월 4일|Effective date: 4 January 2027/);
    return [...new Set([...text.matchAll(/\{\{([^}]*)\}\}/g)].map((m) => m[1]))];
  });
  assert.deepEqual(open, [
    ['주소'],
    ['ADDRESS'],
    ['관할 법원', '주소'],
    ['COURT', 'ADDRESS'],
  ]);
});

it('keeps the present texts until the announced moment and switches every address then', () => {
  const at = Date.parse(HQ_POLICY_FROM);
  assert.equal(new Date(at).toISOString(), '2027-01-03T15:00:00.000Z');
  assert.deepEqual([at - 1, at].map((ms) => isNewHqPolicyInForce(ms)), [false, true]);
  const j4 = '2027-01-04', j27 = '2027-01-27', f2 = '2027-02-02';
  for (const [address, inForce, shown, coming, following] of [
    ['', 'first', 'first', false, j4],
    ['&version=next', 'first', j4, true, j27],
    [`&version=${j4}`, 'first', j4, true, j27],
    [`&version=${j27}`, 'first', j27, true, null],
    ['', j4, j4, false, j27],
    [`&version=${j4}`, j4, j4, false, j27],
    ['&version=next', j4, j27, true, null],
    ['', j27, j27, false, null],
    ['&version=next', j27, j27, false, null],
    [`&version=${j4}`, j27, j27, false, null],
    ['&version=first', j4, j4, false, j27],
    ['&version=2030-01-01', 'first', 'first', false, j4],
  ] as const) {
    assert.deepEqual(resolveLegalVersion(`?view=privacy${address}`, inForce, PRIVACY_EDITIONS), { shown, coming, following }, `${address} ${inForce}`);
  }
  for (const [address, inForce, shown, coming, following] of [
    ['', 'first', 'first', false, j4],
    [`&version=${f2}`, 'first', f2, true, null],
    [`&version=${j27}`, j4, j27, true, f2],
    ['', j27, j27, false, f2],
    ['&version=next', j27, f2, true, null],
    ['', f2, f2, false, null],
    [`&version=${j27}`, f2, f2, false, null],
  ] as const) {
    assert.deepEqual(resolveLegalVersion<LegalEdition>(`?view=terms${address}`, inForce, LEGAL_EDITIONS), { shown, coming, following }, `terms ${address} ${inForce}`);
  }
});

it('changes only the date and the retention sentence on 2 February, after 30 full days of notice', () => {
  assert.equal(new Date(HQ_RETENTION_TERMS_FROM).toISOString(), '2027-02-01T15:00:00.000Z');
  for (const lang of ['ko', 'en'] as const) {
    const read = (date: string) => readFileSync(`docs/legal/hq/${date}/TERMS_OF_SERVICE.${lang}.md`, 'utf8').split('\n');
    const [before, after] = [read('2027-01-27'), read('2027-02-02')];
    const changed = after.filter((line, i) => line !== before[i]);
    assert.equal(after.length, before.length);
    assert.equal(changed.length, 2);
    assert.match(changed[0], lang === 'ko' ? /^시행일: 2027년 2월 2일$/ : /^Effective date: 2 February 2027$/);
    assert.ok(changed[1].includes(lang === 'ko'
      ? `감사 로그 ${HQ_FALLBACK_RETENTION_DAYS}일 보관. AI별 지난 일 기록은 ${HQ_WORK_LOG_RETENTION_DAYS}일 보관합니다.`
      : `${HQ_FALLBACK_RETENTION_DAYS} days of usage, approval requests and activity log. We keep each AI's past work logs for ${HQ_WORK_LOG_RETENTION_DAYS} days.`));
    const quoted = (line: string) => line.replace(/^[^:]+: /, '').replaceAll('’', "'");
    assert.ok(before.join('\n').includes(quoted(RETENTION_NOTICE[lang].now)));
    assert.ok(after.join('\n').includes(quoted(RETENTION_NOTICE[lang].next)));
  }
});

it('changes only the sign-up provider and the old admin key wording in the 27 January texts', () => {
  const read = (date: string, name: string) => readFileSync(`docs/legal/hq/${date}/${name}.md`, 'utf8').split('\n');
  for (const [name, changed] of [['PRIVACY_POLICY.ko', 8], ['PRIVACY_POLICY.en', 8], ['TERMS_OF_SERVICE.ko', 2], ['TERMS_OF_SERVICE.en', 2]] as const) {
    const before = read('2027-01-04', name);
    const after = read('2027-01-27', name);
    assert.equal(before.filter((line) => !after.includes(line)).length, changed, name);
    assert.equal(before.length - after.length, name.startsWith('PRIVACY') ? 1 : 0, name);
    const text = after.join('\n');
    assert.doesNotMatch(text, /GitHub|등록한 사람 기록이 없|have no record of who/, name);
    assert.match(text, /시행일: 2027년 1월 27일|Effective date: 27 January 2027/, name);
    assert.match(text, name.endsWith('ko')
      ? (name.startsWith('TERMS') ? /- Google 계정으로 가입합니다\./ : /계정과 키를 잇는 기록이 없어/)
      : (name.startsWith('TERMS') ? /- You sign up with a Google account\./ : /we keep no lasting record of who added it/), name);
  }
});

it('keeps the sign-up policy in force while the admin key rule waits until 27 January KST', () => {
  const at = Date.parse(HQ_ADMIN_KEY_AGE_FROM);
  assert.equal(new Date(at).toISOString(), '2027-01-26T15:00:00.000Z');
  assert.deepEqual([Date.parse(HQ_POLICY_FROM), at - 1, at].map(ms => [
    isNewHqPolicyInForce(ms), isNewHqPolicyInForce(ms, HQ_ADMIN_KEY_AGE_FROM),
  ]), [[true, false], [true, false], [true, true]]);
});

it('announces the same date, changes and contact in both languages', () => {
  assert.match(POLICY_NOTICE_COPY.ko.title, /2027년 1월 4일/);
  assert.match(POLICY_NOTICE_COPY.en.title, /4 January 2027/);
  assert.equal(POLICY_NOTICE_COPY.ko.changes.length, POLICY_NOTICE_COPY.en.changes.length);
  for (const lang of ['ko', 'en'] as const) assert.match(POLICY_NOTICE_COPY[lang].until, /raymond@ainvtry\.com/);
});

it('does not promise that backups are erased at once', () => {
  for (const [name, backup] of [['PRIVACY_POLICY.ko', /자동 백업/], ['PRIVACY_POLICY.en', /automatic backups/], ['TERMS_OF_SERVICE.ko', /자동 백업/], ['TERMS_OF_SERVICE.en', /automatic backups/]] as const) {
    const text = readFileSync(`docs/legal/hq/2027-01-04/${name}.md`, 'utf8');
    assert.match(text, backup, name);
    assert.doesNotMatch(text, /즉시 파기/, name);
  }
});

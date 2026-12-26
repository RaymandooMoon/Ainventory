import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { describePrivateText, findPrivateText, parsePrivateNames, splitDiff } from '../../scripts/public-text-guard.mjs';

const diffOf = (added: string[], removed: string[] = []) =>
  [
    'diff --git a/src/view.tsx b/src/view.tsx',
    '--- a/src/view.tsx',
    '+++ b/src/view.tsx',
    `@@ -1,${removed.length + 1} +1,${added.length + 1} @@`,
    ' const a = 1;',
    ...removed.map((line) => `-${line}`),
    ...added.map((line) => `+${line}`),
    '',
  ].join('\n');

const message = '회원가입 화면에서 제 키와 몸무게가 옆 사람에게 크게 보여서 불편했어요';
const check = (added: string[], extra: Partial<Parameters<typeof findPrivateText>[0]> = {}, removed: string[] = []) =>
  findPrivateText({ diffText: diffOf(added, removed), names: ['가나다', 'Jane Roe'], ownerNames: ['Hong Gil-dong', 'Gil-dong', '길동'], privateTexts: [message], ...extra });

describe('public text guard', () => {
  test('reads only added lines, also when an added line looks like a file header', () => {
    assert.deepEqual(splitDiff(diffOf(['++ b/x', 'new'], ['old'])), { added: '++ b/x\nnew', before: 'const a = 1;\nold', removed: 'old' });
  });

  test('finds a made-up name, address, signed link and copied words', async () => {
    for (const [line, kind] of [
      ['// 가나다님 제보', 'name'],
      ['// 가 나다 제보', 'name'],
      ['// \\uAC00\\uB098\\uB2E4', 'name'],
      ['// reported by jane roe', 'name'],
      ['function fixForJaneRoe() {}', 'name'],
      ["const to = 'tester9@private-mail.kr';", 'email'],
      ["const img = 'https://ainvtry.com/api/admin/cbt-feedback/12/screenshot?exp=1799999999&sig=abc123';", 'signed_link'],
      ["const img = '/screenshot?att=0&amp;sig=abc123';", 'signed_link'],
      ['// 제 키와 몸무게가   옆 사람에게 크게 보여서', 'private_text'],
    ]) {
      assert.deepEqual(await check([line]), [kind], line);
    }
    assert.deepEqual(await check(['// 제 키와 몸무게가', '옆 사람에게 크게 보여서']), ['private_text'], 'over two lines');
    assert.deepEqual(await check(['// 저는 치료 중이에요 도와줘요'], { privateTexts: ['저는 치료 중이에요 도와줘요'] }), ['private_text'], 'a short report, whole');
    assert.deepEqual(await check(['x'], { paths: ['src/가나다.ts'] }), ['name'], 'a file name');
  });

  test('lets ordinary code through', async () => {
    assert.deepEqual(
      await check([
        "import x from 'pkg@1.2.3';",
        "const icon = 'logo@2x.png';",
        "const mail = 'someone@example.com';",
        'const url = `/screenshot?sig=${sig}&exp=${exp}`;',
        "const label = '키와 몸무게';",
        'const janeRoad = 1;',
      ]),
      []
    );
    assert.deepEqual(await check(['const annotation = 1;'], { names: ['Ann', 'A', '', null] }), []);
    assert.deepEqual(await check(["read('src/components/WardrobeView.jsx')"], { privateTexts: ['src/components/WardrobeView.jsx 고쳐줘'] }), []);
  });

  test('text that the changed lines or the repository already held is not a leak', async () => {
    const shown = '제 키와 몸무게가 옆 사람에게 크게 보여서';
    assert.deepEqual(await check([`<b>${shown}</b>`], {}, [`<p>${shown}</p>`]), []);
    const asked: string[] = [];
    const isKnown = async (text: string) => asked.push(text) > 0;
    assert.deepEqual(await check([`// ${shown}`, "const to = 'tester9@private-mail.kr';"], { isKnown }), []);
    assert.deepEqual(asked, ['tester9@private-mail.kr', shown]);
  });

  test('a name in the lines around the change does not excuse a new copy', async () => {
    const diffText = diffOf(['// 가나다님 요청']).replace(' const a = 1;', ' // 가나다');
    assert.deepEqual(await findPrivateText({ diffText, names: ['가나다'], ownerNames: ['x y'] }), ['name']);
    assert.deepEqual(await check(['// 가나다 (이동)'], {}, ['// 가나다']), []);
  });

  test('a name counts in any order, spacing and case', async () => {
    for (const line of ['// Roe Jane', '// ROE, JANE', '// janeroe', 'const roe_jane = 1;', '// Jane-Roe']) {
      assert.deepEqual(await check([line]), ['name'], line);
    }
    // One entry with the hyphen covers the joined, spaced and hyphened spellings.
    for (const line of ['// Gildong Hong', '// HONG GIL DONG', '// gil-dong hong', 'const hongGildong = 1;', '// gildong', '// 홍길동님', '// 홍 길동']) {
      assert.deepEqual(await check([line]), ['name'], line);
    }
    assert.deepEqual(await check(['// Jane met Roe'], { names: ['Jane Roe'] }), []);
    assert.deepEqual(parsePrivateNames(' Jane Roe; 가나다 ;'), ['Jane Roe', '가나다']);
  });

  test('without the list of private names nothing is safe to push', async () => {
    for (const raw of [undefined, '', ' ; ']) {
      assert.deepEqual(await check(['const a = 2;'], { ownerNames: parsePrivateNames(raw) }), ['not_configured']);
    }
    assert.match(describePrivateText(['not_configured']), /PRIVATE_NAMES/);
  });

  test("the reporter's own address is never known text", async () => {
    const line = ["const to = 'tester9@private-mail.kr';"];
    assert.deepEqual(await check(line, { privateTexts: ['tester9@private-mail.kr'], isKnown: () => true }), ['email']);
    assert.deepEqual(await check(line, {}, line), []);
    assert.deepEqual(await check([...line, ...line], {}, line), ['email'], 'one removed, two added');
  });

  test('the reason names the kind, never the text', () => {
    assert.match(describePrivateText(['name', 'email']), /이름.*이메일/);
  });
});

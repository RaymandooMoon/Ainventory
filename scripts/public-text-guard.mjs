/**
 * scripts/public-text-guard.mjs
 * ---------------------------------------------------------------------------
 * Last check before an AI-written patch is pushed to the public repository.
 *
 * The model reads private text (a tester's report, the owner's note, a chairman
 * directive), so its patch can copy that text into code, comments or tests.
 * `findPrivateText` looks only at the ADDED lines of a diff. It has no I/O; the caller
 * says through `isKnown` whether a text is already part of the app.
 */

const MIN_RUN = 20;
const MIN_WHOLE_TEXT = 12;
const MIN_LETTERS = 8;

/** Fixed texts: safe for the public log and for rooms that visitors can read. */
export const PRIVATE_TEXT_PUBLIC_REASON =
  '공개 저장소에 올릴 수 없는 내용이 수정안에 있거나, 없다고 확인하지 못해 올리지 않았습니다. / Private text was found in the patch or could not be ruled out, so nothing was pushed.';

const KIND_LABELS = {
  name: '제보자 이름 / reporter name',
  email: '이메일 주소 / e-mail address',
  signed_link: '서명된 링크 / signed link',
  private_text: '제보·지시·메모 원문 / words of the report, directive or note',
  not_configured: 'GitHub secret(작업 컴퓨터는 환경 변수) PRIVATE_NAMES가 비어 있어 검사하지 못함 / PRIVATE_NAMES is empty, so names could not be checked',
};

/** @param {string[]} kinds */
export function describePrivateText(kinds) {
  return `${PRIVATE_TEXT_PUBLIC_REASON} (${kinds.map((kind) => KIND_LABELS[kind] || kind).join(', ')})`;
}

const EMAIL_RE = /[\p{L}\p{N}._%+-]+@(?:[\p{L}\p{N}-]+\.)+\p{L}{2,}/giu;
const PLACEHOLDER_EMAIL_RE = /@(?:[a-z0-9-]+\.)*example(?:\.[a-z]{2,3}){0,2}$/i;
const IMAGE_NAME_RE = /\.(?:png|jpe?g|webp|avif|gif|svg)$/i;
// A literal value only: code such as `?sig=${sig}` is fine.
const SIGNED_LINK_RE = /[?&](?:amp;)?(?:sig|exp|signature|x-goog-signature|x-amz-signature)=[\w%+/.-]+/i;
const REPO_PATH_RE = /(?<![\w./-])(?:src|server|scripts|docs|tests|public|worker)\/[\w./-]+\.\w{1,5}/g;

/** @param {unknown} raw */
function normalize(raw) {
  return String(raw ?? '')
    .replace(/\\u\{([0-9a-f]{1,6})\}|\\u([0-9a-f]{4})/gi, (all, braced, plain) => {
      const code = Number.parseInt(braced || plain, 16);
      return code <= 0x10ffff ? String.fromCodePoint(code) : all;
    })
    .replace(/\\[nrt]/g, ' ')
    .normalize('NFC')
    .replace(/[\u200b-\u200d\u2060\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Splits a unified diff into the added text (with the names of touched files) and the
 * removed text and the text that was there before (removed and context lines).
 * @param {string} diffText
 */
export function splitDiff(diffText) {
  const added = [];
  const before = [];
  const removed = [];
  let inHunk = false;
  for (const line of String(diffText || '').split('\n')) {
    if (line.startsWith('diff --git ')) {
      inHunk = false;
    } else if (line.startsWith('@@ ')) {
      inHunk = true;
    } else if (inHunk) {
      if (line.startsWith('+')) added.push(line.slice(1));
      else if (line.startsWith('-') || line.startsWith(' ')) before.push(line.slice(1));
      if (line.startsWith('-')) removed.push(line.slice(1));
    }
  }
  return { added: added.join('\n'), before: before.join('\n'), removed: removed.join('\n') };
}

/** Every order of up to four words. @param {string[]} words @returns {string[][]} */
function orders(words) {
  if (words.length < 2) return [words];
  if (words.length > 4) return [words, [...words].reverse()];
  return words.flatMap((word, i) => orders([...words.slice(0, i), ...words.slice(i + 1)]).map((rest) => [word, ...rest]));
}

/** @param {string} text @param {string} name */
function countName(text, name) {
  // One Latin word needs word limits ("ann" is not in "annotation"). Several words match in any
  // order, with any separator or none ("Roe, Jane", "janeroe"). Korean names take particles.
  if (/^[ -\u024f]+$/.test(name)) {
    const words = name.split(/[^a-z0-9\u00c0-\u024f]+/).filter(Boolean);
    if (words.length === 0) return 0;
    const source =
      words.length > 1
        ? orders(words).map((order) => order.join('[\\s_.,-]*')).join('|')
        : `(?<![a-z0-9\u00c0-\u024f])${words[0]}(?![a-z0-9\u00c0-\u024f])`;
    return text.match(new RegExp(source, 'g'))?.length || 0;
  }
  return text.replace(/\s/g, '').split(name.replace(/\s/g, '')).length - 1;
}

/**
 * Names that must never be public whoever wrote the text, from the secret `PRIVATE_NAMES`
 * ("Jane Roe; 가나다"). They are not listed here, because this file is public too.
 * @param {string | undefined} raw
 */
export function parsePrivateNames(raw) {
  return String(raw || '').split(/[;\n]/).map((name) => name.trim()).filter(Boolean);
}

/** @param {string} text */
function countLetters(text) {
  return text.match(/\p{L}/gu)?.length || 0;
}

/** @param {string} text */
function windowsOf(text) {
  const out = new Set();
  for (let i = 0; i + MIN_RUN <= text.length; i += 1) out.add(text.slice(i, i + MIN_RUN));
  return out;
}

/**
 * Runs of `privateText` that the patch adds and that the changed lines did not hold before.
 * @param {string} privateText
 * @param {{ text: string, windows: Set<string> }} added
 * @param {{ text: string, windows: Set<string> }} before
 * @returns {string[]}
 */
function copiedRuns(privateText, added, before) {
  const runs = [];
  // A repository path in a directive is not private.
  for (const part of String(privateText || '').replace(REPO_PATH_RE, '\u0000').split('\u0000')) {
    const text = normalize(part);
    if (text.length < MIN_RUN) {
      if (
        text.length >= MIN_WHOLE_TEXT &&
        countLetters(text) >= MIN_LETTERS &&
        added.text.includes(text) &&
        !before.text.includes(text)
      ) {
        runs.push(text);
      }
      continue;
    }
    let start = -1;
    for (let i = 0; i + MIN_RUN <= text.length + 1; i += 1) {
      const piece = text.slice(i, i + MIN_RUN);
      const hit =
        piece.length === MIN_RUN &&
        added.windows.has(piece) &&
        !before.windows.has(piece) &&
        countLetters(piece) >= MIN_LETTERS;
      if (hit && start < 0) start = i;
      if (!hit && start >= 0) {
        runs.push(text.slice(start, i + MIN_RUN - 1));
        start = -1;
      }
    }
  }
  return runs;
}

/**
 * @param {{
 *   diffText: string,
 *   paths?: string[],
 *   names?: unknown[],
 *   ownerNames: string[],
 *   privateTexts?: unknown[],
 *   isKnown?: (text: string) => boolean | Promise<boolean>,
 * }} params `ownerNames` comes from parsePrivateNames; empty means the check cannot be done, so nothing is safe.
 *   `isKnown` answers whether the app already shows the text.
 * @returns {Promise<string[]>} kinds found, never the text itself; empty means safe to push
 */
export async function findPrivateText({ diffText, paths = [], names = [], ownerNames, privateTexts = [], isKnown = () => false }) {
  const split = splitDiff(diffText);
  const addedText = normalize([split.added, ...paths].join('\n'));
  const beforeText = normalize(split.before);
  // A name or address may only move: context lines that already hold it never excuse a new copy.
  const removedText = normalize(split.removed);
  const privateEmails = new Set(normalize([...names, ...privateTexts].join('\n')).match(EMAIL_RE) || []);
  const added = { text: addedText, windows: windowsOf(addedText) };
  const before = { text: beforeText, windows: windowsOf(beforeText) };
  const kinds = new Set(ownerNames.length === 0 ? ['not_configured'] : []);

  for (const raw of [...names, ...ownerNames]) {
    const name = normalize(raw);
    if (name.length >= 2 && name !== '익명 테스터' && countName(addedText, name) > countName(removedText, name)) {
      kinds.add('name');
    }
  }
  const addedEmails = addedText.match(EMAIL_RE) || [];
  const removedEmails = removedText.match(EMAIL_RE) || [];
  for (const email of new Set(addedEmails)) {
    if (PLACEHOLDER_EMAIL_RE.test(email) || IMAGE_NAME_RE.test(email)) continue;
    const count = (/** @type {string[]} */ list) => list.filter((one) => one === email).length;
    if (count(addedEmails) <= count(removedEmails)) continue;
    // The reporter's own address is private even when the repository happens to hold it.
    if (privateEmails.has(email) || !(await isKnown(email))) kinds.add('email');
  }
  if (SIGNED_LINK_RE.test(addedText)) kinds.add('signed_link');
  for (const privateText of privateTexts) {
    for (const run of copiedRuns(String(privateText || ''), added, before)) {
      if (!(await isKnown(run.trim()))) kinds.add('private_text');
    }
  }
  return [...kinds];
}

/** Arguments for `git`, exit 0 when `text` is already shown by the app (`src`) in the commit `ref`. */
export function gitKnownTextArgs(text, ref = 'HEAD') {
  return ['grep', '-q', '-i', '-F', '-e', text, ref, '--', 'src'];
}

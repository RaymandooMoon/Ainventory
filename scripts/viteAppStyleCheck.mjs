import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const SKIP_AT_RULE = /^@(?:(?:-webkit-|-moz-)?keyframes|property|font-face|page|theme)\b/i;

/** @param {string} ch */
function isAsciiDigit(ch) {
  return ch >= '0' && ch <= '9';
}

/** @param {string} ch */
function isHexDigit(ch) {
  return (ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f') || (ch >= 'A' && ch <= 'F');
}

/** @param {string} ch */
function isIdentNameChar(ch) {
  return (
    (ch >= 'a' && ch <= 'z') ||
    (ch >= 'A' && ch <= 'Z') ||
    isAsciiDigit(ch) ||
    ch === '_' ||
    ch === '-' ||
    ch.charCodeAt(0) >= 0x80
  );
}

/** @param {string} ch */
function isIdentStartChar(ch) {
  return !isAsciiDigit(ch) && isIdentNameChar(ch);
}

/** @param {string} css */
function stripCommentsStringsAndUrls(css) {
  let out = '';
  let i = 0;
  while (i < css.length) {
    const ch = css[i];
    if (ch === '\\') {
      out += css.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (ch === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      out += ' ';
      i = end === -1 ? css.length : end + 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      let j = i + 1;
      while (j < css.length) {
        if (css[j] === '\\') {
          j += css[j + 1] === '\r' && css[j + 2] === '\n' ? 3 : 2;
          continue;
        }
        if (css[j] === ch) {
          j += 1;
          break;
        }
        j += 1;
      }
      out += ch + ch;
      i = j;
      continue;
    }
    if (
      (ch === 'u' || ch === 'U') &&
      css.slice(i, i + 4).toLowerCase() === 'url(' &&
      !isIdentNameChar(out[out.length - 1] ?? '')
    ) {
      let j = i + 4;
      while (j < css.length && /\s/.test(css[j])) j += 1;
      if (css[j] === '"' || css[j] === "'") {
        const quote = css[j];
        j += 1;
        while (j < css.length) {
          if (css[j] === '\\') {
            j += css[j + 1] === '\r' && css[j + 2] === '\n' ? 3 : 2;
            continue;
          }
          if (css[j] === quote) {
            j += 1;
            break;
          }
          j += 1;
        }
      }
      while (j < css.length) {
        if (css[j] === '\\') {
          j += 2;
          continue;
        }
        if (css[j] === ')') {
          j += 1;
          break;
        }
        j += 1;
      }
      out += 'url()';
      i = j;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/**
 * Reads a CSS escape starting at the backslash index.
 * @param {string} str
 * @param {number} index
 * @returns {{ value: string, nextIndex: number } | null}
 */
function readCssEscape(str, index) {
  const next = str[index + 1];
  if (next === undefined || next === '\n' || next === '\r' || next === '\f') return null;
  if (isHexDigit(next)) {
    let end = index + 2;
    while (end < str.length && end < index + 7 && isHexDigit(str[end])) end += 1;
    const codePoint = Number.parseInt(str.slice(index + 1, end), 16);
    const value =
      codePoint === 0 || codePoint > 0x10ffff || (codePoint >= 0xd800 && codePoint <= 0xdfff)
        ? '\uFFFD'
        : String.fromCodePoint(codePoint);
    if (str[end] === '\r' && str[end + 1] === '\n') end += 2;
    else if (
      str[end] === ' ' ||
      str[end] === '\t' ||
      str[end] === '\n' ||
      str[end] === '\r' ||
      str[end] === '\f'
    ) {
      end += 1;
    }
    return { value, nextIndex: end };
  }
  return { value: next, nextIndex: index + 2 };
}

/**
 * @param {string} selector
 * @param {number} start
 * @returns {{ name: string, nextIndex: number } | null}
 */
function readClassName(selector, start) {
  let i = start;
  let name = '';
  const first = selector[i];
  if (first === undefined) return null;

  if (first === '\\') {
    const esc = readCssEscape(selector, i);
    if (!esc) return null;
    name += esc.value;
    i = esc.nextIndex;
  } else if (first === '-') {
    const second = selector[i + 1];
    if (second === undefined) return null;
    if (second === '\\') {
      const esc = readCssEscape(selector, i + 1);
      if (!esc) return null;
      name += '-' + esc.value;
      i = esc.nextIndex;
    } else if (isIdentStartChar(second)) {
      name += '-';
      i += 1;
    } else {
      return null;
    }
  } else if (isIdentStartChar(first)) {
    name += first;
    i += 1;
  } else {
    return null;
  }

  while (i < selector.length) {
    const ch = selector[i];
    if (ch === '\\') {
      const esc = readCssEscape(selector, i);
      if (!esc) break;
      name += esc.value;
      i = esc.nextIndex;
    } else if (isIdentNameChar(ch)) {
      name += ch;
      i += 1;
    } else {
      break;
    }
  }

  return name ? { name, nextIndex: i } : null;
}

/**
 * @param {string} selector
 * @param {Set<string>} names
 */
function extractClassesFromSelector(selector, names) {
  for (let i = 0; i < selector.length; i += 1) {
    const ch = selector[i];
    if (ch === '\\') {
      i += 1;
      continue;
    }
    if (ch === '[') {
      i += 1;
      while (i < selector.length) {
        if (selector[i] === '\\') {
          i += 2;
          continue;
        }
        if (selector[i] === ']') break;
        i += 1;
      }
      continue;
    }
    if (ch === '.') {
      const parsed = readClassName(selector, i + 1);
      if (parsed) {
        names.add(parsed.name);
        i = parsed.nextIndex - 1;
      }
    }
  }
}

/**
 * Extracts CSS-unescaped class names from rule selectors.
 * @param {string} css
 * @returns {Set<string>}
 */
export function classNamesInCss(css) {
  const cleaned = stripCommentsStringsAndUrls(css);
  /** @type {Set<string>} */
  const names = new Set();
  /** @type {Array<'rule' | 'at' | 'skip'>} */
  const stack = [];
  let bufStart = 0;

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (ch === '\\') {
      i += 1;
      continue;
    }
    if (ch === '{') {
      const header = cleaned.slice(bufStart, i).trim();
      bufStart = i + 1;
      if (stack[stack.length - 1] === 'skip') {
        stack.push('skip');
      } else if (header.startsWith('@')) {
        stack.push(SKIP_AT_RULE.test(header) ? 'skip' : 'at');
      } else {
        extractClassesFromSelector(header, names);
        stack.push('rule');
      }
    } else if (ch === '}') {
      bufStart = i + 1;
      stack.pop();
    } else if (ch === ';') {
      bufStart = i + 1;
    }
  }

  return names;
}

/** @param {string} specifier */
async function loadTailwindPackage(specifier) {
  try {
    return await import(specifier);
  } catch (err) {
    const code = /** @type {{ code?: string }} */ (err)?.code;
    if (code !== 'ERR_MODULE_NOT_FOUND' && code !== 'MODULE_NOT_FOUND') throw err;
    const requireFromVite = createRequire(import.meta.resolve('@tailwindcss/vite'));
    const resolved = requireFromVite.resolve(specifier);
    return await import(pathToFileURL(resolved).href);
  }
}

/**
 * @param {string} repoRoot
 * @returns {Promise<Set<string>>}
 */
export async function expectedAppClassNames(repoRoot) {
  const srcDir = path.resolve(repoRoot, 'src');
  const entryCss = path.join(srcDir, 'index.css');
  const css = await fs.readFile(entryCss, 'utf8');
  const [{ compile }, { Scanner }] = await Promise.all([
    loadTailwindPackage('@tailwindcss/node'),
    loadTailwindPackage('@tailwindcss/oxide'),
  ]);
  const compiler = await compile(css, { base: srcDir, from: entryCss, onDependency() {} });
  const candidates = new Scanner({
    sources: [{ base: srcDir, pattern: '**/*', negated: false }],
  }).scan();
  const names = classNamesInCss(compiler.build(candidates));
  // Without the utilities import this set would shrink together with the build and hide the loss.
  if (!names.has('min-h-[44px]')) throw new Error('src/index.css no longer brings in the utility classes.');
  return names;
}

/**
 * Stops the build when the CSS a chunk brings in misses classes compiled from src/index.css.
 * `entries` are chunk names: an html page whose only script is shared has no chunk of its own.
 * @param {{ repoRoot: string; entries: string[]; expected?: Iterable<string> }} options
 * @returns {import('vite').Plugin}
 */
export function appStyleCheck({ repoRoot, entries, expected }) {
  return {
    name: 'app-style-check',
    apply: 'build',
    enforce: 'post',
    generateBundle: {
      order: 'post',
      async handler(_options, bundle) {
        const expectedSet =
          expected === undefined ? await expectedAppClassNames(repoRoot) : new Set(expected);
        const chunks = Object.values(bundle).filter((item) => item.type === 'chunk');

        for (const entryName of entries) {
          const entry = chunks.find((chunk) => chunk.name === entryName);
          if (!entry) {
            this.error(`app-style-check: chunk "${entryName}" was not found in the build bundle.`);
            continue;
          }

          /** @type {Set<string>} */
          const visited = new Set();
          const queue = [entry.fileName];
          /** @type {Set<string>} */
          const cssFiles = new Set();

          while (queue.length > 0) {
            const id = queue.pop();
            if (!id || visited.has(id)) continue;
            visited.add(id);

            const item = bundle[id];
            if (!item || item.type !== 'chunk') continue;

            const importedCss = item.viteMetadata?.importedCss;
            if (importedCss) {
              for (const cssName of importedCss) cssFiles.add(cssName);
            }
            for (const dep of item.imports) {
              if (!visited.has(dep)) queue.push(dep);
            }
            for (const dep of item.dynamicImports) {
              if (!visited.has(dep)) queue.push(dep);
            }
          }

          /** @type {string[]} */
          const cssParts = [];
          for (const cssName of cssFiles) {
            const asset = bundle[cssName];
            if (!asset || asset.type !== 'asset') {
              this.error(
                `app-style-check: entry "${entryName}" references missing CSS asset "${cssName}".`
              );
              continue;
            }
            cssParts.push(
              typeof asset.source === 'string'
                ? asset.source
                : Buffer.from(asset.source).toString('utf8')
            );
          }

          const present = classNamesInCss(cssParts.join('\n'));
          /** @type {string[]} */
          const missing = [];
          for (const name of expectedSet) {
            if (!present.has(name)) missing.push(name);
          }
          if (missing.length > 0) {
            missing.sort();
            const sample = missing.slice(0, 20).join(', ');
            this.error(
              `app-style-check: entry "${entryName}" is missing ${missing.length} app CSS class(es): ${sample}`
            );
          }
        }
      },
    },
  };
}

/**
 * A small parser for the legal markdown in docs/legal/hq (decision D12).
 * It returns plain-text blocks, so the page renders them as React text and
 * never injects HTML. Only the shapes those documents use are supported.
 */
import { resolveHqLang } from '../hqCopy.ts';

export type LegalLang = 'en' | 'ko';

/** `?lang=ko|en` wins (the language switch link sets it); otherwise the browser language. */
export function pickLegalLang(search: string, navigatorLang: string): LegalLang {
  const asked = new URLSearchParams(search).get('lang');
  return asked === 'ko' || asked === 'en' ? asked : resolveHqLang(navigatorLang);
}

export type LegalBlock =
  | { kind: 'h1' | 'h2' | 'h3' | 'note' | 'p'; text: string }
  | { kind: 'list'; items: string[] }
  | { kind: 'table'; head: string[]; rows: string[][] };

const PENDING: Record<LegalLang, string> = { en: '(to be confirmed)', ko: '(확정 전)' };

/** Fills `{{...}}` gaps with a visible "to be confirmed" and strips inline markdown. */
export function fillLegalText(text: string, lang: LegalLang): string {
  return text
    .replace(/\{\{[^}]*\}\}/g, PENDING[lang])
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*([^*]*)\*\*/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .trim();
}

const cells = (line: string, lang: LegalLang) =>
  line.trim().replace(/^\||\|$/g, '').split('|').map((cell) => fillLegalText(cell, lang));

const isTableRule = (line: string) => /^\|?\s*:?-{3,}/.test(line.trim());

function classify(line: string): 'blank' | 'heading' | 'note' | 'list' | 'table' | 'text' {
  const t = line.trim();
  if (!t) return 'blank';
  if (/^#{1,3} /.test(t)) return 'heading';
  if (t.startsWith('>')) return 'note';
  if (/^[-*] /.test(t)) return 'list';
  if (t.startsWith('|')) return 'table';
  return 'text';
}

function takeRun(lines: string[], start: number, type: ReturnType<typeof classify>): string[] {
  const run: string[] = [];
  for (let i = start; i < lines.length && classify(lines[i]) === type; i += 1) run.push(lines[i]);
  return run;
}

function toBlock(type: ReturnType<typeof classify>, run: string[], lang: LegalLang): LegalBlock {
  if (type === 'heading') {
    const level = run[0].trim().indexOf(' ');
    return { kind: (['h1', 'h2', 'h3'] as const)[level - 1], text: fillLegalText(run[0].trim().slice(level + 1), lang) };
  }
  if (type === 'note') return { kind: 'note', text: fillLegalText(run.map((l) => l.trim().replace(/^>\s?/, '')).join(' '), lang) };
  if (type === 'list') return { kind: 'list', items: run.map((l) => fillLegalText(l.trim().slice(2), lang)) };
  if (type === 'table') {
    const [head, ...rest] = run;
    return { kind: 'table', head: cells(head, lang), rows: rest.filter((l) => !isTableRule(l)).map((l) => cells(l, lang)) };
  }
  return { kind: 'p', text: fillLegalText(run.map((l) => l.trim()).join(' '), lang) };
}

export function parseLegalMarkdown(md: string, lang: LegalLang): LegalBlock[] {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const blocks: LegalBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    const type = classify(lines[i]);
    if (type === 'blank') {
      i += 1;
      continue;
    }
    const run = type === 'heading' ? [lines[i]] : takeRun(lines, i, type);
    blocks.push(toBlock(type, run, lang));
    i += run.length;
  }
  return blocks;
}

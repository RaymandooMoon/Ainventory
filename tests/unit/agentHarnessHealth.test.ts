import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const REPO_ROOT = process.cwd();
const AGENT_DIR = path.join(REPO_ROOT, '.agent');

function parseFrontmatter(markdown: string): Record<string, string> | null {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return null;
  const fields: Record<string, string> = {};
  for (const rawLine of match[1].split(/\r?\n/)) {
    const colonIdx = rawLine.indexOf(':');
    if (colonIdx <= 0 || /^\s/.test(rawLine)) continue;
    const key = rawLine.slice(0, colonIdx).trim();
    const val = rawLine
      .slice(colonIdx + 1)
      .trim()
      .replace(/^['"]|['"]$/g, '');
    fields[key] = val;
  }
  return fields;
}

function collectMarkdownFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectMarkdownFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
      results.push(full);
    }
  }
  return results.sort();
}

test('no duplicate .agents root symlink exists that would stall Antigravity workspace/skill indexing', () => {
  const dotAgentsPath = path.join(REPO_ROOT, '.agents');
  assert.equal(
    fs.existsSync(dotAgentsPath),
    false,
    '.agents must not exist at repo root (causes 4x duplicate scan & context deadline exceeded in Antigravity)',
  );
  let lstatExists = false;
  try {
    fs.lstatSync(dotAgentsPath);
    lstatExists = true;
  } catch {
    lstatExists = false;
  }
  assert.equal(lstatExists, false, '.agents broken or active symlink must not exist at repo root');

  const gitignore = fs.readFileSync(path.join(REPO_ROOT, '.gitignore'), 'utf8');
  assert.match(gitignore, /^\.agents\/?$/m, '.gitignore should guard against committing .agents directory/symlink');
});

test('AGENTS.md stays within per-turn rule budget without <user_rules> truncation while preserving all core laws', () => {
  const agentsMdPath = path.join(REPO_ROOT, 'AGENTS.md');
  const content = fs.readFileSync(agentsMdPath, 'utf8');
  const byteLen = Buffer.byteLength(content, 'utf8');

  assert.ok(
    byteLen <= 12_000,
    `AGENTS.md is ${byteLen} bytes (limit 12,000 bytes) — oversized AGENTS.md truncates <user_rules> and starves always_on rules`,
  );

  // Mandatory Ainventory sections & 8 Antigravity project laws must remain intact
  const requiredMarkers = [
    '0-1.',
    '0-2.',
    '0-3.',
    '0-4.',
    'IsDaemon: true',
    '.oxlintrc.json',
    'stitch-first-ui.md',
    'humanizer-ui-gate.md',
    'PRODUCTION_SECRETS_CHECKLIST.json',
    'process-map-curator',
    'pr-test-analyzer',
    'Prompt Defense Baseline',
    '.agent/reference/CLAUDE.orig.md',
    '.agent/reference/AGENTS.orig.md',
  ];
  for (const marker of requiredMarkers) {
    assert.ok(content.includes(marker), `AGENTS.md must retain mandatory guidance marker: ${marker}`);
  }
});

test('all .agent/rules markdown files have explicit YAML triggers and combined always_on budget avoids truncation/glob bombs', () => {
  const rulesDir = path.join(AGENT_DIR, 'rules');
  const ruleFiles = collectMarkdownFiles(rulesDir);
  assert.ok(ruleFiles.length >= 30, 'expected all domain rule files to be present');

  const validTriggers = new Set(['always_on', 'model_decision', 'glob', 'manual']);
  let alwaysOnBytes = Buffer.byteLength(fs.readFileSync(path.join(REPO_ROOT, 'AGENTS.md'), 'utf8'), 'utf8');
  let tsxGlobCount = 0;

  for (const file of ruleFiles) {
    const rel = path.relative(REPO_ROOT, file);
    const content = fs.readFileSync(file, 'utf8');
    const fm = parseFrontmatter(content);
    assert.ok(fm, `${rel} is missing YAML frontmatter (--- trigger: ... ---)`);
    assert.ok(
      validTriggers.has(fm.trigger),
      `${rel} has invalid or missing trigger "${fm.trigger}" (expected always_on | model_decision | glob | manual)`,
    );

    if (fm.trigger === 'model_decision' || fm.trigger === 'manual') {
      assert.ok(
        fm.description && fm.description.length >= 10,
        `${rel} with trigger: ${fm.trigger} must include a clear description`,
      );
    }

    if (fm.trigger === 'always_on') {
      alwaysOnBytes += Buffer.byteLength(content, 'utf8');
    }

    if (fm.trigger === 'glob' && fm.globs && fm.globs.includes('.tsx')) {
      tsxGlobCount += 1;
    }
  }

  assert.ok(
    alwaysOnBytes <= 22_000,
    `Combined AGENTS.md + always_on rules = ${alwaysOnBytes} bytes (must be <= 22,000 bytes to fit <user_rules> without truncation)`,
  );
  assert.ok(
    tsxGlobCount <= 3,
    `Found ${tsxGlobCount} glob rules matching .tsx simultaneously — convert heavy reference rules to model_decision to prevent 60KB+ context spikes`,
  );
});

test('all .agent/agents subagent definitions have valid frontmatter and use model: inherit', () => {
  const agentsDir = path.join(AGENT_DIR, 'agents');
  const agentFiles = collectMarkdownFiles(agentsDir);
  assert.ok(agentFiles.length >= 30, 'expected subagent definitions in .agent/agents/');

  for (const file of agentFiles) {
    const rel = path.relative(REPO_ROOT, file);
    const content = fs.readFileSync(file, 'utf8');
    const fm = parseFrontmatter(content);
    assert.ok(fm, `${rel} is missing YAML frontmatter`);
    assert.ok(fm.name && fm.name.length > 0, `${rel} is missing name in frontmatter`);
    assert.ok(fm.description && fm.description.length > 0, `${rel} is missing description in frontmatter`);
    assert.equal(
      fm.model,
      'inherit',
      `${rel} has model: ${fm.model} — Antigravity subagents must default to model: inherit`,
    );
  }
});

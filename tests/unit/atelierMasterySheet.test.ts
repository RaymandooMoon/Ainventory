import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

function readText(relPath: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

describe('AtelierMasterySheet stale-response guards and title error handling', () => {
  it('guards allocate, respec, and title actions against close or account changes', () => {
    const src = readText('src/components/progression/AtelierMasterySheet.tsx');

    assert.match(src, /userId\?: number \| string \| null;/);
    assert.match(src, /activeRef\.current = Boolean\(open\);[\s\S]*?sessionSeqRef\.current \+= 1;/);
    assert.match(
      src,
      /const beginActionGuard = \(\) => \{[\s\S]*?getCurrentDeviceMemberId\(\) === ownerId;/
    );

    const allocStart = src.indexOf('const handleAllocate = async');
    const respecStart = src.indexOf('const handleRespec = async', allocStart);
    const titleStart = src.indexOf('const handleTitleSelect = async', respecStart);
    const titleEnd = src.indexOf('return (', titleStart);
    assert.ok(allocStart > 0 && respecStart > allocStart && titleStart > respecStart && titleEnd > titleStart);

    for (const block of [
      src.slice(allocStart, respecStart),
      src.slice(respecStart, titleStart),
      src.slice(titleStart, titleEnd),
    ]) {
      assert.match(block, /const isCurrent = beginActionGuard\(\);/);
      assert.match(block, /if \(!isCurrent\(\)\) return;/);
      assert.match(block, /finally\s*\{\s*if \(isCurrent\(\)\) setBusy\(false\);\s*\}/);
      assert.ok(block.indexOf('if (!isCurrent()) return;') < block.indexOf('onProgressionChange('));
    }
  });

  it('catches title update errors, shows the existing error sentence, and keeps the old title', () => {
    const src = readText('src/components/progression/AtelierMasterySheet.tsx');
    const titleStart = src.indexOf('const handleTitleSelect = async');
    const titleEnd = src.indexOf('return (', titleStart);
    assert.ok(titleStart > 0 && titleEnd > titleStart);
    const block = src.slice(titleStart, titleEnd);

    assert.match(block, /if \(res\.ok && res\.progression\)\s*\{\s*onProgressionChange\(res\.progression\);\s*\}\s*else\s*\{/);
    assert.match(block, /resolveSkillErrorMessage\(/);
    assert.match(block, /Could not change title\./);
    assert.match(block, /칭호를 변경하지 못했습니다\./);
    assert.match(block, /catch\s*\{[\s\S]*?Network error\. Try again\.[\s\S]*?잠시 후 다시 시도해 주세요\./);
    assert.equal((block.match(/onProgressionChange\(/g) || []).length, 1);
  });
});

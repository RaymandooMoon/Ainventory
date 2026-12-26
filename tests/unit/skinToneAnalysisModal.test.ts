import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

function readText(relPath: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

describe('SkinToneAnalysisModal demo preview, partial save recovery, and sample photo copy', () => {
  it('skips saveServerHandednessConfig and local persistence for site demo accounts', () => {
    const src = readText('src/components/SkinToneAnalysisModal.jsx');
    const commitStart = src.indexOf('const commitAvatarStudioChanges = async');
    const commitEnd = src.indexOf('const activeSeasonMeta =', commitStart);
    assert.ok(commitStart >= 0 && commitEnd > commitStart);
    const body = src.slice(commitStart, commitEnd);

    assert.match(body, /const isSiteDemo = isSiteDemoUser\(user\);/);
    assert.match(
      body,
      /if \(!isSiteDemo\) \{\s*saveSteps\.push\(\{\s*key: 'handedness',\s*run: \(\) => saveServerHandednessConfig\(cleanedSpec\.dominantHand\),\s*\}\);\s*\}/
    );
    assert.match(
      body,
      /setAvatarSpec\(cleanedSpec, \{ throwOnStorageError: !isSiteDemo, persist: !isSiteDemo \}\);/
    );
    assert.match(body, /setAvatarSpec\(reconciledSpec, \{ persist: !isSiteDemo \}\);/);
  });

  it('tracks completed save steps, restores only unsaved fields, and reports which parts were saved', () => {
    const src = readText('src/components/SkinToneAnalysisModal.jsx');
    const commitStart = src.indexOf('const commitAvatarStudioChanges = async');
    const commitEnd = src.indexOf('const activeSeasonMeta =', commitStart);
    assert.ok(commitStart >= 0 && commitEnd > commitStart);
    const body = src.slice(commitStart, commitEnd);

    assert.match(body, /const savedStepKeys = \[\];/);
    assert.match(body, /savedStepKeys\.push\(step\.key\);/);
    assert.match(body, /savedSet\.has\('handedness'\)/);
    assert.match(body, /savedSet\.has\('body'\)/);
    assert.match(body, /savedSet\.has\('skin'\)/);
    assert.match(body, /if \(!savedSet\.has\('skin'\)\) \{\s*setStoredVtonStylePreference\(prevStylePref\);\s*\}/);
    assert.match(body, /if \(savedStepKeys\.length > 0\)/);
    assert.match(body, /일부 설정만 저장됐어요/);
    assert.match(body, /Only Part of Your Settings Was Saved/);
    assert.match(body, /저장됐지만/);
    assert.match(body, /Not saved \(restored\)/);
  });

  it('labels sample portraits as preview-only without storage and never persists them as the member photo', () => {
    const src = readText('src/components/SkinToneAnalysisModal.jsx');

    assert.match(src, /const isSamplePreviewOnly = isSampleSource && !candidateFaceUrl;/);
    assert.match(src, /const hasOwnFacePhoto = isFacePhotoActive && !isSamplePreviewOnly;/);
    assert.match(
      src,
      /const persistedFacePhotoUrl = isSamplePreviewOnly \? null : draftSpec\.appearance\.facePhotoUrl;/
    );
    assert.match(src, /facePhotoUrl: persistedFacePhotoUrl,/);
    assert.match(src, /hasFacePhoto: hasOwnFacePhoto,/);
    assert.match(src, /data-user-face-active=\{hasOwnFacePhoto \? 'true' : 'false'\}/);
    assert.match(src, /샘플 사진으로 미리 보는 중/);
    assert.match(src, /Previewing With Sample Photo/);
    assert.match(src, /샘플 이미지를 사용 중이며 아무것도 저장되지 않아요/);
    assert.match(src, /Using a sample picture and nothing is stored/);
    assert.match(src, /샘플 미리보기 · 저장 안 됨/);
    assert.match(src, /Sample Preview · Not Stored/);
  });
});

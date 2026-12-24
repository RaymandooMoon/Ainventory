import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const ROOT = path.resolve(process.cwd());

describe('Step 4 sample sign-up notice, AI chat panel reason, and Studio fix guard', () => {
  it('shows sign-up notice with sign-in button and hides Access Denied / admin email for sample accounts in PermissionDeniedModal', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/components/PermissionDeniedModal.jsx'), 'utf8');
    assert.ok(src.includes('const isSampleAccount = Boolean(user?.isSampleDemo || isSiteDemoUser(user));'));
    assert.ok(src.includes("tx(lang, '회원가입 후 이용할 수 있습니다.', 'Available after sign-up')"));
    assert.ok(src.includes('{!isSampleAccount && ('));
    assert.ok(src.includes('data-permission-denied-signin="true"'));
    assert.ok(src.includes('onSignIn?.()'));
  });

  it('opens the sign-up notice panel with the AI chat reason inside it instead of a hidden toast in App.jsx', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/App.jsx'), 'utf8');
    const aiIdx = src.indexOf('onOpenAiChat={() => {');
    assert.ok(aiIdx > 0);
    const aiBlock = src.slice(aiIdx, aiIdx + 700);
    assert.ok(aiBlock.includes('setPermissionDeniedDetail('));
    assert.ok(aiBlock.includes("featureLabelEn: 'Closet AI Chat'"));
    assert.equal(aiBlock.includes('showToast('), false);
    assert.equal(aiBlock.includes('handleOpenAccountSheet()'), false);
    assert.ok(src.includes('onSignIn={!isEmbedMode ? handleLogout : undefined}'));
  });

  it('routes Studio2DFittingViewer Fix generated fitting image button through the sample notice instead of regeneration', () => {
    const src = fs.readFileSync(
      path.join(ROOT, 'src/components/Studio2DFittingViewer.jsx'),
      'utf8'
    );
    const fixIdx = src.indexOf('const handleOpenFixModal = useCallback');
    assert.ok(fixIdx > 0);
    const fixBlock = src.slice(fixIdx, fixIdx + 700);
    assert.ok(fixBlock.includes("guardUserPermission(user, 'btn:outfits:ai_vton')"));
    assert.ok(fixBlock.includes('notifyPermissionDenied'));
    assert.ok(fixBlock.includes('showSampleFlatLayNotice()'));
  });
});

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

function readText(relPath: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

describe('Embedded studio auth-form and demo-logout guard', () => {
  it('hides #account-logout-btn in AccountSettingsSheet only when embed session AND demo user', () => {
    const src = readText('src/components/AccountSettingsSheet.jsx');

    assert.match(
      src,
      /import\s*\{[\s\S]*?isLiveAppEmbedSession,[\s\S]*?isSiteDemoUser,[\s\S]*?\}\s*from\s*'\.\.\/utils\/api\.ts';/
    );
    assert.match(
      src,
      /const isSampleAccount\s*=\s*Boolean\(user\?\.isSampleDemo \|\| isSiteDemo\);\s*const isEmbedDemo\s*=\s*isLiveAppEmbedSession\(\)\s*&&\s*isSampleAccount;/
    );
    assert.match(
      src,
      /\{!isEmbedDemo && \(\s*logoutLookConfirmUnconfirmed \|\| logoutLookConfirmCount > 0 \? \(\s*<div className="hig-sheet-card" data-logout-look-album-confirm="true"[\s\S]*?\) : \(\s*<button\s+id="account-logout-btn"/
    );

    assert.match(src, /const canDeleteAccount = !isSampleAccount && !isEmbedDemo;/);
    assert.match(src, /const canChangePassword = !isSampleAccount && !isEmbedDemo;/);
    assert.match(src, /\{canChangePassword && \(\s*<div className="hig-sheet-card" data-password-change-card="true">/);

    const shouldHide = (isEmbed: boolean, isSampleDemo: boolean, isSiteDemo: boolean): boolean =>
      isEmbed && Boolean(isSampleDemo || isSiteDemo);

    assert.equal(shouldHide(true, true, false), true);
    assert.equal(shouldHide(true, false, true), true);
    assert.equal(shouldHide(true, false, false), false);
    assert.equal(shouldHide(false, true, false), false);
    assert.equal(shouldHide(false, false, true), false);
    assert.equal(shouldHide(false, false, false), false);
  });

  it('renders only sampleDemoRow and error area inside atelier-monolith in embed mode, while keeping full auth UI for /app', () => {
    const src = readText('src/components/LoginView.jsx');

    assert.match(
      src,
      /aria-label=\{\s*isEmbedMode\s*\?\s*isEn\s*\?\s*'Trial panel'\s*:\s*'체험 시작 패널'\s*:\s*isEn\s*\?\s*'Authentication panel'\s*:\s*'로그인 및 회원가입 패널'\s*\}/
    );

    const monolithStart = src.indexOf('className={`atelier-monolith');
    const monolithEnd = src.indexOf('</section>', monolithStart);
    assert.ok(monolithStart > 0 && monolithEnd > monolithStart, 'Expected atelier-monolith section');
    const monolithSrc = src.slice(monolithStart, monolithEnd);

    const splitToken = ') : (';
    const embedStart = monolithSrc.indexOf('{isEmbedMode ? (');
    const branchSplit = monolithSrc.indexOf(splitToken, embedStart);
    assert.ok(embedStart > 0 && branchSplit > embedStart, 'Expected isEmbedMode ternary inside monolith');

    const embedBranch = monolithSrc.slice(embedStart, branchSplit);
    const nonEmbedBranch = monolithSrc.slice(branchSplit + splitToken.length);

    // Embed branch shows only sampleDemoRow and the existing error note
    assert.match(embedBranch, /\{sampleDemoRow\}/);
    assert.match(embedBranch, /\{error && \(/);
    assert.match(embedBranch, /className="atelier-inline-note"/);
    // Retry restarts the trial: the sign-in inputs it would otherwise focus are not mounted here
    assert.match(embedBranch, /onClick=\{handleEnterSampleDemo\}/);

    // Embed branch must not render divider, social buttons, tabs, forms, forgot password, or submit button
    for (const forbidden of [
      'atelier-demo-or-divider',
      'or sign in',
      '또는 로그인',
      'GoogleSignInButton',
      'appleSignInBtnId',
      'atelier-segmented',
      'authTabLoginId',
      'authTabRegisterId',
      'auth-panel-login',
      'auth-panel-password-reset',
      'auth-panel-register',
      'forgot-password-toggle-btn',
      'login-submit-btn',
      'send-otp-btn',
      'verify-otp-btn',
      'complete-register-btn',
      '<form',
    ]) {
      assert.equal(
        embedBranch.includes(forbidden),
        false,
        `Embed branch must not contain ${forbidden}`
      );
    }

    // Non-embed (/app) branch keeps all auth UI and DOM contract ids
    for (const required of [
      'GoogleSignInButton',
      'CARBON_DOM_CONTRACT.appleSignInBtnId',
      'atelier-divider',
      'CARBON_DOM_CONTRACT.authTabLoginId',
      'CARBON_DOM_CONTRACT.authTabRegisterId',
      'auth-panel-login',
      'auth-panel-password-reset',
      'auth-panel-register',
      'forgot-password-toggle-btn',
      'login-submit-btn',
      'send-otp-btn',
      'verify-otp-btn',
      'complete-register-btn',
      '{sampleDemoRow}',
    ]) {
      assert.equal(
        nonEmbedBranch.includes(required),
        true,
        `Non-embed branch must keep ${required}`
      );
    }

    // Privacy and terms links stay outside the monolith so they render in both modes
    const footerStart = src.indexOf('<footer className="atelier-legal-footer">', monolithEnd);
    assert.ok(footerStart > monolithEnd, 'Legal footer must remain after atelier-monolith');
    const footerSrc = src.slice(footerStart, src.indexOf('</footer>', footerStart));
    assert.match(footerSrc, /id="login-privacy-policy-btn"/);
    assert.match(footerSrc, /id="login-terms-btn"/);
  });

  it('removes dead .atelier-demo-or-divider CSS while preserving .atelier-divider', () => {
    const css = readText('src/components/auth/loginAtelier.css');
    const loginSrc = readText('src/components/LoginView.jsx');

    assert.equal(loginSrc.includes('atelier-demo-or-divider'), false);
    assert.equal(css.includes('atelier-demo-or-divider'), false);
    assert.match(css, /\.atelier-divider\s*\{/);
    assert.match(css, /\.atelier-divider::before,\s*\.atelier-divider::after\s*\{/);
  });
});

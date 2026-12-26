// Store review prep: Gemini AI-processing consent gate (5.1.2(i)) and native notification toggles (2.1).
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import {
  AI_CONSENT_DECLINE_COOLDOWN_MS,
  AI_CONSENT_DECLINED_REASON,
  __resetAiConsentGateForTests,
  clearAiConsentDeclineCooldown,
  ensureAiProcessingConsent,
  hasAiProcessingConsent,
  isAiConsentGatedUser,
  isAiConsentRequiredError,
  registerAiConsentPrompt,
  requestAiProcessingConsent,
  syncAiConsentFromUser,
  verifyAndSyncAiConsent,
} from '../../src/services/aiConsentGate.ts';
import { AI_CONSENT_COPY } from '../../src/components/common/aiConsentCopy.ts';
import { resolveStudioStatusCapsule } from '../../src/services/studioStatusCapsule.ts';
import { mapVtonRequestErrorReason } from '../../src/services/vton2d/progressiveSynthesisServer.ts';
import {
  isNativeCapacitorShellSync,
  shouldShowNotificationSettings,
} from '../../src/utils/nativeBridge.ts';

describe('AI processing consent gate', () => {
  let now = 1_000_000;
  beforeEach(() => {
    now = 1_000_000;
    __resetAiConsentGateForTests(() => now);
  });

  it('gates only real signed-in accounts (not sample guests, site demo or id 0)', () => {
    assert.equal(isAiConsentGatedUser({ id: 7 }), true);
    assert.equal(isAiConsentGatedUser({ id: 0 }), false);
    assert.equal(isAiConsentGatedUser({ id: 7, isSampleDemo: true }), false);
    assert.equal(isAiConsentGatedUser({ id: 7, isSiteDemo: true }), false);
    assert.equal(isAiConsentGatedUser(null), false);
  });

  it('lets ungated or already-consented users through without asking', async () => {
    let asked = 0;
    registerAiConsentPrompt((resolve) => {
      asked += 1;
      resolve(false);
    });
    syncAiConsentFromUser({ id: 0, isSampleDemo: true });
    assert.equal(await ensureAiProcessingConsent(), true);
    syncAiConsentFromUser({ id: 3, aiProcessingConsentAt: '2026-12-21T00:00:00.000Z' });
    assert.equal(hasAiProcessingConsent(), true);
    assert.equal(await ensureAiProcessingConsent(), true);
    assert.equal(asked, 0);
  });

  it('asks once for concurrent callers and remembers an agreement', async () => {
    syncAiConsentFromUser({ id: 3, aiProcessingConsentAt: null });
    let asked = 0;
    let answer: ((granted: boolean) => void) | null = null;
    registerAiConsentPrompt((resolve) => {
      asked += 1;
      answer = resolve;
    });
    const a = ensureAiProcessingConsent();
    const b = ensureAiProcessingConsent();
    assert.equal(asked, 1);
    answer!(true);
    assert.deepEqual(await Promise.all([a, b]), [true, true]);
    assert.equal(hasAiProcessingConsent(), true);
    assert.equal(await ensureAiProcessingConsent(), true);
    assert.equal(asked, 1);
  });

  it('does not send after "not now" and does not nag automatic retries, but a fresh tap asks again', async () => {
    syncAiConsentFromUser({ id: 3 });
    let asked = 0;
    registerAiConsentPrompt((resolve) => {
      asked += 1;
      resolve(false);
    });
    assert.equal(await ensureAiProcessingConsent(), false);
    assert.equal(await ensureAiProcessingConsent(), false);
    assert.equal(asked, 1, 'automatic retry inside the cooldown is answered without a modal');
    now += AI_CONSENT_DECLINE_COOLDOWN_MS + 1;
    assert.equal(await ensureAiProcessingConsent(), false);
    assert.equal(asked, 2);
    clearAiConsentDeclineCooldown();
    assert.equal(await requestAiProcessingConsent(), false);
    assert.equal(asked, 3, 'a user tap clears the cooldown');
  });

  it('refuses (never sends) when no modal is mounted', async () => {
    syncAiConsentFromUser({ id: 3 });
    assert.equal(await ensureAiProcessingConsent(), false);
  });

  it('withdrawal from settings closes the gate again', async () => {
    syncAiConsentFromUser({ id: 3, aiProcessingConsentAt: '2026-12-21T00:00:00.000Z' });
    assert.equal(hasAiProcessingConsent(), true);
    syncAiConsentFromUser({ id: 3, aiProcessingConsentAt: null });
    assert.equal(hasAiProcessingConsent(), false);
  });

  it('verifyAndSyncAiConsent catches withdrawal elsewhere and fails closed on live check errors', async () => {
    syncAiConsentFromUser({ id: 3, aiProcessingConsentAt: '2026-12-21T00:00:00.000Z' });
    assert.equal(hasAiProcessingConsent(), true);

    const withdrawn = await verifyAndSyncAiConsent(async () => ({
      id: 3,
      aiProcessingConsentAt: null,
    }));
    assert.equal(withdrawn.verified, true);
    assert.equal(hasAiProcessingConsent(), false);
    assert.equal(await ensureAiProcessingConsent(), false);

    syncAiConsentFromUser({ id: 3, aiProcessingConsentAt: '2026-12-21T00:00:00.000Z' });
    const errored = await verifyAndSyncAiConsent(async () => {
      throw new Error('network error');
    });
    assert.equal(errored.verified, false);
    assert.equal(hasAiProcessingConsent(), false);

    let called = 0;
    const ungated = await verifyAndSyncAiConsent(async () => {
      called += 1;
      return null;
    }, { id: 0, isSampleDemo: true });
    assert.equal(ungated.verified, true);
    assert.equal(called, 0);
  });

  it('recognises the server 428 body and maps it to a calm studio message', () => {
    const err = { status: 428, data: { code: 'AI_CONSENT_REQUIRED' } };
    assert.equal(isAiConsentRequiredError(err), true);
    assert.equal(isAiConsentRequiredError({ status: 403, data: { code: 'PERMISSION_DENIED' } }), false);
    assert.equal(mapVtonRequestErrorReason(err, false, false), AI_CONSENT_DECLINED_REASON);
    const ko = resolveStudioStatusCapsule(AI_CONSENT_DECLINED_REASON, 'ko');
    assert.equal(ko.message, 'Google AI 처리에 동의하면 피팅 이미지를 만들 수 있어요');
    assert.equal(ko.action, 'retry');
    const en = resolveStudioStatusCapsule(AI_CONSENT_DECLINED_REASON, 'en');
    assert.equal(en.message, 'Allow Google AI processing to create try-on images');
  });

  it('keeps the consent copy in KO/EN pairs and names what, to whom, why and the way out', () => {
    const pairs: Array<{ ko: string; en: string }> = [];
    for (const value of Object.values(AI_CONSENT_COPY)) {
      if (Array.isArray(value)) pairs.push(...value);
      else pairs.push(value as { ko: string; en: string });
    }
    for (const pair of pairs) {
      assert.ok(pair.ko.trim(), 'ko copy present');
      assert.ok(pair.en.trim(), 'en copy present');
    }
    assert.match(AI_CONSENT_COPY.sentItems[0].ko, /얼굴/);
    assert.match(AI_CONSENT_COPY.sentItems[0].en, /face/);
    assert.match(AI_CONSENT_COPY.recipient.en, /Google Gemini API/);
    assert.match(AI_CONSENT_COPY.declineNote.en, /say no/);
    assert.doesNotMatch(AI_CONSENT_COPY.declineNote.en, /Nothing is sent/i);
    assert.match(AI_CONSENT_COPY.desc.ko, /Google/);
    assert.match(AI_CONSENT_COPY.desc.en, /Google/);
    const combinedKo = [
      AI_CONSENT_COPY.title.ko,
      AI_CONSENT_COPY.desc.ko,
      ...AI_CONSENT_COPY.sentItems.map((item) => item.ko),
    ].join(' ');
    const combinedEn = [
      AI_CONSENT_COPY.title.en,
      AI_CONSENT_COPY.desc.en,
      ...AI_CONSENT_COPY.sentItems.map((item) => item.en),
    ]
      .join(' ')
      .toLowerCase();
    // Every inference requested in the onboarding prompt must be disclosed in both KO and EN.
    for (const token of ['성별', '연령대', '키', '몸무게', '체지방률', '체형']) {
      assert.ok(combinedKo.includes(token), `title+desc+sentItems.ko missing ${token}`);
      assert.ok(AI_CONSENT_COPY.purpose.ko.includes(token), `purpose.ko missing ${token}`);
    }
    for (const token of ['gender', 'age group', 'height', 'weight', 'body fat', 'build']) {
      assert.ok(combinedEn.includes(token), `title+desc+sentItems.en missing ${token}`);
      assert.ok(
        AI_CONSENT_COPY.purpose.en.toLowerCase().includes(token),
        `purpose.en missing ${token}`
      );
    }
    // No unverifiable promises about Google's data handling.
    for (const pair of pairs) {
      assert.doesNotMatch(pair.en, /train/i);
      assert.doesNotMatch(pair.ko, /학습/);
    }
  });
});

describe('Native notification toggles (web push only for now)', () => {
  it('detects the Capacitor native shell synchronously', () => {
    assert.equal(isNativeCapacitorShellSync(undefined), false);
    assert.equal(isNativeCapacitorShellSync({}), false);
    assert.equal(isNativeCapacitorShellSync({ Capacitor: { isNativePlatform: () => false } }), false);
    assert.equal(isNativeCapacitorShellSync({ Capacitor: { isNativePlatform: () => true } }), true);
    assert.equal(
      isNativeCapacitorShellSync({
        Capacitor: {
          isNativePlatform: () => {
            throw new Error('bridge not ready');
          },
        },
      }),
      false
    );
  });

  it('hides the toggles in the iOS/Android app and keeps them on the web', () => {
    assert.equal(shouldShowNotificationSettings({ canManageAccount: true, isNativeShell: false }), true);
    assert.equal(shouldShowNotificationSettings({ canManageAccount: true, isNativeShell: true }), false);
    assert.equal(shouldShowNotificationSettings({ canManageAccount: false, isNativeShell: false }), false);
  });
});

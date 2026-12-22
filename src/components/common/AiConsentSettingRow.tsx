import { useState } from 'react';
import type { UserProfile } from '../../contracts/carbonDesignContract.ts';
import {
  clearAiConsentDeclineCooldown,
  requestAiProcessingConsent,
  syncAiConsentFromUser,
} from '../../services/aiConsentGate.ts';
import { setAiProcessingConsent } from '../../services/aiConsentService.ts';
import { localizeApiMessage, tx } from '../../utils/i18n.ts';
import { emitStatusCapsule, triggerHaptic } from '../../utils/nativeBridge.ts';

export interface AiConsentSettingRowProps {
  user: UserProfile | null;
  lang?: string;
  theme?: string;
  onUserUpdated?: (user: UserProfile) => void;
}

/**
 * Account Settings row for the Google Gemini AI-processing consent.
 * Turning it on shows the full consent modal; turning it off withdraws right away.
 */
export default function AiConsentSettingRow({
  user,
  lang = 'ko',
  theme = 'light',
  onUserUpdated,
}: AiConsentSettingRowProps) {
  const [saving, setSaving] = useState(false);
  // The modal host and this row both hand the updated user back to App, which re-renders us.
  const isOn = Boolean(user?.aiProcessingConsentAt);
  const isDark = theme === 'dark';

  const handleToggle = async () => {
    if (saving) return;
    triggerHaptic('selection');
    if (!isOn) {
      // Same disclosure as the first time: the modal saves the consent itself.
      clearAiConsentDeclineCooldown();
      await requestAiProcessingConsent();
      return;
    }
    setSaving(true);
    try {
      const res = await setAiProcessingConsent(false);
      if (res?.user) {
        syncAiConsentFromUser(res.user);
        onUserUpdated?.(res.user);
      }
      emitStatusCapsule(tx(lang, 'AI 처리 동의를 철회했어요', 'AI processing consent withdrawn'));
    } catch (err) {
      const raw = err instanceof Error ? err.message : '';
      emitStatusCapsule(
        localizeApiMessage(raw, lang) ||
          tx(lang, '설정을 저장하지 못했어요', 'Could not save the setting')
      );
    } finally {
      setSaving(false);
    }
  };

  const title = tx(lang, 'Google AI 처리 동의', 'Google AI processing');

  return (
    <div
      className="hig-sheet-row-between"
      data-ai-consent-setting-row="true"
      style={{
        marginTop: 16,
        paddingTop: 16,
        borderTop: '1px solid var(--card-border, rgba(128,128,128,0.16))',
        gap: 12,
        alignItems: 'center',
      }}
    >
      <div style={{ minWidth: 0, flex: 1 }}>
        <div className="hig-body" style={{ fontWeight: 620, wordBreak: 'keep-all' }}>
          {title}
        </div>
        <div className="hig-caption" style={{ wordBreak: 'keep-all' }}>
          {isOn
            ? tx(
                lang,
                '온보딩 추정(사진·성별·연령대 힌트, 사진에서 추정할 수 있을 때 성별·연령대·키·몸무게·체지방률·체형 미리 채움)과 실사 AI 피팅(얼굴 사진·신체 치수·옷 사진)에 Google Gemini를 써요.',
                'Uses Google Gemini for onboarding estimates (your photo and gender/age-group hints to prefill gender, age group, height, weight, body fat and build when the photo allows it) and realistic AI try-on (face photo, body measurements and garment photos).'
              )
            : tx(
                lang,
                '꺼져 있어요. 프로필·체형 추정과 실사 AI 피팅에 사진은 보내지 않고 키·몸무게는 직접 입력해요.',
                "Off. Your photo isn't sent for profile and body estimates or realistic AI try-on; you enter your height and weight yourself."
              )}
        </div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={isOn}
        aria-label={title}
        data-ai-consent-toggle="true"
        disabled={saving}
        onClick={() => void handleToggle()}
        style={{
          position: 'relative',
          width: 44,
          height: 26,
          borderRadius: 999,
          border: '1px solid var(--border-subtle, rgba(128,128,128,0.28))',
          background: isOn
            ? isDark
              ? '#f5f5f7'
              : '#111111'
            : isDark
              ? 'rgba(255,255,255,0.12)'
              : 'rgba(0,0,0,0.08)',
          padding: 0,
          flexShrink: 0,
          cursor: saving ? 'wait' : 'pointer',
          transition: 'background-color 180ms ease',
        }}
      >
        <span
          aria-hidden="true"
          style={{
            position: 'absolute',
            top: 2,
            left: isOn ? 20 : 2,
            width: 20,
            height: 20,
            borderRadius: '50%',
            background: isOn ? (isDark ? '#111111' : '#ffffff') : isDark ? '#e5e5ea' : '#ffffff',
            boxShadow: '0 1px 3px rgba(0,0,0,0.22)',
            transition: 'left 180ms ease',
          }}
        />
      </button>
    </div>
  );
}

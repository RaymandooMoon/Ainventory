import { Camera, ShieldCheck, X } from 'lucide-react';
import { tx } from '../../utils/i18n.ts';
import { triggerHaptic } from '../../utils/nativeBridge.ts';
import '../../styles/deviceFaceNotice.css';

interface DeviceFacePrivacyBannerProps {
  lang?: string;
  onRegisterFace: () => void;
  onDismiss: () => void;
}

export default function DeviceFacePrivacyBanner({
  lang = 'ko',
  onRegisterFace,
  onDismiss,
}: DeviceFacePrivacyBannerProps) {
  return (
    <div
      className="dfp-banner-wrap"
      data-device-face-banner="true"
      role="status"
      aria-live="polite"
    >
      <div className="dfp-banner">
        <div className="dfp-banner-left">
          <span className="dfp-icon-badge" aria-hidden="true">
            <ShieldCheck size={17} />
          </span>
          <div className="dfp-copy">
            <span className="dfp-title">
              {tx(lang, '얼굴 사진은 기기 안에만 보관돼요', 'Face photos stay on each device')}
            </span>
            <span className="dfp-desc">
              {tx(
                lang,
                '옷장과 체형 정보는 그대로 불러왔어요. 개인정보 보호를 위해 얼굴 사진은 서버에 저장하지 않으니, 이 기기에서 얼굴을 쓰려면 한 번만 다시 등록해 주세요.',
                'Your wardrobe and body profile are already synced. For your privacy, face photos are never saved on our servers, so add your photo once on this device.'
              )}
            </span>
          </div>
        </div>

        <div className="dfp-actions">
          <button
            type="button"
            className="dfp-cta-btn"
            data-device-face-register-btn="true"
            onClick={() => {
              triggerHaptic('selection');
              onRegisterFace();
            }}
          >
            <Camera size={14} aria-hidden="true" />
            <span>{tx(lang, '얼굴 등록', 'Add face')}</span>
          </button>
          <button
            type="button"
            className="dfp-dismiss-btn"
            data-device-face-dismiss-btn="true"
            aria-label={tx(lang, '안내 닫기', 'Dismiss notice')}
            onClick={() => {
              triggerHaptic('selection');
              onDismiss();
            }}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}

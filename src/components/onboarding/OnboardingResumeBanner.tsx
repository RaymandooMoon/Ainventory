import { ArrowRight } from 'lucide-react';
import type { UserProfile } from '../../contracts/carbonDesignContract.ts';
import { tx } from '../../utils/i18n.ts';
import { triggerHaptic } from '../../utils/nativeBridge.ts';
import './onboardingAtelier.css';

interface OnboardingResumeBannerProps {
  user: UserProfile | null | undefined;
  garmentCount: number;
  lang?: string;
  onResume: () => void;
}

export default function OnboardingResumeBanner({
  user,
  garmentCount,
  lang = 'ko',
  onResume,
}: OnboardingResumeBannerProps) {
  const completedCount = Math.min(4, Math.max(0, Number(user?.onboarding?.completedCount ?? 0)));
  const totalSteps = Number(user?.onboarding?.totalSteps ?? 4);
  const subtitle =
    garmentCount === 0
      ? tx(
          lang,
          '기본 옷 6벌을 담고 바로 입혀 보세요',
          'Add 6 starter pieces and try them on'
        )
      : tx(
          lang,
          '체형과 피부톤을 넣으면 코디가 더 잘 맞아요',
          'Add your body and skin tone for better matches'
        );

  return (
    <div
      className="ob-resume-banner-wrap"
      data-testid="onboarding-resume-banner"
      role="region"
      aria-label={tx(lang, '온보딩 설정 이어하기', 'Continue Atelier Setup')}
    >
      <div className="ob-resume-banner">
        <div className="ob-resume-left">
          <span className="ob-resume-ring" aria-hidden="true">
            {completedCount}/{totalSteps}
          </span>
          <div className="ob-resume-copy">
            <span className="ob-resume-title">
              {tx(lang, '아틀리에 초기 설정 이어하기', 'Finish Your Atelier Setup')}
            </span>
            <span className="ob-resume-desc">{subtitle}</span>
          </div>
        </div>
        <button
          id="onboarding-resume-banner-btn"
          type="button"
          className="ob-resume-btn"
          onClick={() => {
            triggerHaptic('selection');
            onResume();
          }}
        >
          <span>{tx(lang, '이어하기', 'Continue')}</span>
          <ArrowRight size={13} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

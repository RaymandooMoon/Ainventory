/**
 * Shared Premium membership feature catalog & helper predicates.
 * All user-facing KO/EN copy is audited under the Ainventory Humanizer UI gate.
 */

export const PREMIUM_FEATURE_KEYS = Object.freeze([
  'turnaround_360',
  'place_backdrop',
  'original_hd',
  'smart_care',
  'calendar_export',
  'wardrobe_analytics',
  'ai_look_variants',
  'weather_glass_control',
  'general',
]);

export const PREMIUM_FEATURE_CATALOG = Object.freeze({
  turnaround_360: Object.freeze({
    key: 'turnaround_360',
    titleKo: '360° 전체 각도 피팅은 프리미엄 기능이에요',
    titleEn: '360° full-angle fitting is a Premium feature',
    descKo:
      '기본 계정에서는 정면 피팅만 먼저 보여드려요. 프리미엄 계정에서는 처음부터 앞·옆·뒤 8개 각도를 한 번에 생성해 바로 돌려볼 수 있어요.',
    descEn:
      'Standard accounts render a front view first. Premium generates all 8 front, side, and back angles in one go so you can rotate immediately.',
    ctaKo: 'CBT 무료 업그레이드 후 360° 보기',
    ctaEn: 'Upgrade free for CBT & view 360°',
    dismissKo: '정면 피팅만 계속 보기',
    dismissEn: 'Keep front view only',
  }),
  place_backdrop: Object.freeze({
    key: 'place_backdrop',
    titleKo: '장소 배경 합성은 프리미엄 기능이에요',
    titleEn: 'Custom place backdrops are a Premium feature',
    descKo:
      '약속 장소나 여행지 배경에 맞춰 내 코디 조명을 자연스럽게 맞추는 기능은 프리미엄 계정에서 이용할 수 있어요.',
    descEn:
      'Preview your outfit relit against real venues, street views, and travel destinations on a Premium account.',
    ctaKo: 'CBT 무료 업그레이드 후 배경 열기',
    ctaEn: 'Upgrade free for CBT & open backdrops',
    dismissKo: '기본 스튜디오 배경 유지하기',
    dismissEn: 'Keep default studio backdrop',
  }),
  original_hd: Object.freeze({
    key: 'original_hd',
    titleKo: '고화질 원본 화보 보기는 프리미엄 기능이에요',
    titleEn: 'Full-resolution lookbook export is a Premium feature',
    descKo:
      '합성된 고화질 원본 화보를 크게 확대해 확인하고 기기에 저장하는 기능은 프리미엄 계정에서 이용할 수 있어요.',
    descEn:
      'Inspect and save crisp full-resolution outfit lookbooks directly to your device on a Premium account.',
    ctaKo: 'CBT 무료 업그레이드 후 원본 보기',
    ctaEn: 'Upgrade free for CBT & view original',
    dismissKo: '닫기',
    dismissEn: 'Close',
  }),
  smart_care: Object.freeze({
    key: 'smart_care',
    titleKo: '스마트 세탁 · 케어 관리는 프리미엄 기능이에요',
    titleEn: 'Smart Laundry & Care is a Premium feature',
    descKo:
      '착용 횟수에 따른 세탁 바구니 자동 분류와 주변 세탁·수선소 안내는 프리미엄 계정에서 이용할 수 있어요.',
    descEn:
      'Track wear-based laundry queues and nearby dry-cleaning or alteration care on a Premium account.',
    ctaKo: 'CBT 무료 업그레이드 후 케어 열기',
    ctaEn: 'Upgrade free for CBT & open Care',
    dismissKo: '닫기',
    dismissEn: 'Close',
  }),
  calendar_export: Object.freeze({
    key: 'calendar_export',
    titleKo: '코디 캘린더 내보내기는 프리미엄 기능이에요',
    titleEn: 'Calendar export (.ics) is a Premium feature',
    descKo:
      '기록한 코디 일정을 캘린더 파일(.ics)로 내보내 Apple·Google 캘린더와 함께 보는 기능은 프리미엄 계정에서 이용할 수 있어요.',
    descEn:
      'Export your outfit log as an .ics file for Apple or Google Calendar on a Premium account.',
    ctaKo: 'CBT 무료 업그레이드 후 내보내기',
    ctaEn: 'Upgrade free for CBT & export',
    dismissKo: '닫기',
    dismissEn: 'Close',
  }),
  wardrobe_analytics: Object.freeze({
    key: 'wardrobe_analytics',
    titleKo: '옷장 심화 리포트는 프리미엄 기능이에요',
    titleEn: 'Advanced wardrobe insights are a Premium feature',
    descKo:
      '벌당 착용 단가 분석과 오래 안 입은 옷 정리 안내는 프리미엄 계정에서 바로 확인할 수 있어요.',
    descEn:
      'Unlock deeper cost-per-wear insights and unworn garment recommendations on a Premium account.',
    ctaKo: 'CBT 무료 업그레이드 후 리포트 보기',
    ctaEn: 'Upgrade free for CBT & open report',
    dismissKo: '닫기',
    dismissEn: 'Close',
  }),
  ai_look_variants: Object.freeze({
    key: 'ai_look_variants',
    titleKo: 'Look별 3가지 코디 비교는 프리미엄 기능이에요',
    titleEn: 'Comparing 3 outfits per Look is a Premium feature',
    descKo:
      '기본 계정에서는 Look 1과 Look 2의 1번 대표 코디를 매일 새로 받아볼 수 있어요. 같은 스타일에서 2번과 3번 다른 조합까지 비교해 입어보려면 프리미엄 계정이 필요합니다.',
    descEn:
      'Standard accounts get a fresh primary outfit (Option 1) for Look 1 and Look 2 each day. Upgrade to Premium to unlock Options 2 and 3 built from other pieces in your closet.',
    ctaKo: 'CBT 무료 업그레이드 후 2, 3번 코디 열기',
    ctaEn: 'Upgrade free for CBT & unlock Options 2–3',
    dismissKo: '1번 코디만 계속 보기',
    dismissEn: 'Keep Option 1 only',
  }),
  weather_glass_control: Object.freeze({
    key: 'weather_glass_control',
    titleKo: '날씨 글래스 끄기는 프리미엄 기능이에요',
    titleEn: 'Clean Glass Mode is a Premium feature',
    descKo:
      '기본 계정에서는 바깥 실제 날씨와 미세먼지가 글래스 화면에 그대로 반영돼요. 날씨 효과 없이 깔끔한 유리 화면으로 쓰려면 프리미엄 계정이 필요합니다.',
    descEn:
      'Standard accounts always reflect live local weather and air quality across glass surfaces. Upgrade to Premium to switch to clean glass anytime.',
    ctaKo: 'CBT 무료 업그레이드 후 클린 글래스 열기',
    ctaEn: 'Upgrade free for CBT & unlock Clean Glass',
    dismissKo: '실시간 날씨 글래스 계속 쓰기',
    dismissEn: 'Keep live weather glass',
  }),
  general: Object.freeze({
    key: 'general',
    titleKo: '프리미엄 기능을 무료로 체험해 보세요',
    titleEn: 'Try every Premium feature free during CBT',
    descKo:
      '360° 회전 피팅, 장소 배경 합성, Look별 3가지 코디 비교, 클린 글래스 전환, 스마트 세탁·케어까지 지금 모두 열어둘 수 있어요.',
    descEn:
      'Unlock 360° rotation fitting, real place backdrops, 3 outfit options per Look, Clean Glass Mode, and smart laundry care right away.',
    ctaKo: 'CBT 무료 업그레이드 시작하기',
    ctaEn: 'Start free CBT Premium',
    dismissKo: '나중에 하기',
    dismissEn: 'Maybe later',
  }),
});

export const CBT_FREE_UPGRADE_COPY = Object.freeze({
  pillKo: 'CBT 기간 무료 혜택',
  pillEn: 'Free during CBT',
  cardTitleKo: '지금은 CBT 기간 무료 업그레이드',
  cardTitleEn: 'CBT Free Upgrade Open',
  freeTagKo: '무료',
  freeTagEn: 'Free',
  cardSubKo:
    '결제 정보 없이 버튼 한 번으로 프리미엄 계정으로 전환되고, 방금 선택한 기능이 바로 열립니다.',
  cardSubEn:
    'Switch to Premium in one tap with no card required, and the feature you tapped opens right away.',
  footnoteKo: '결제 정보 입력 없음 · CBT 종료 전 미리 알려드려요',
  footnoteEn: 'No billing details required · We notify you before CBT ends',
  upgradingKo: '프리미엄 전환 중...',
  upgradingEn: 'Upgrading to Premium...',
  upgradedToastKo: '프리미엄 회원으로 무료 업그레이드되었어요.',
  upgradedToastEn: 'Upgraded to Premium free for CBT.',
});

/**
 * Returns true if the current user already has Premium access (or is in public Sample Demo mode).
 * @param {Record<string, any> | null | undefined} user
 * @returns {boolean}
 */
export function hasPremiumFeatureAccess(user) {
  if (!user) return true;
  if (user.isSiteDemo || user.isSampleDemo) return true;
  if (user.role === 'admin') return true;
  if (user.isPremium === true) return true;
  const tier = String(user.subscriptionTier ?? user.subscription_tier ?? '').trim().toLowerCase();
  return tier === 'premium' || tier === 'pro';
}

/**
 * Strict entitlement check for features that must remain locked for guests,
 * Sample Demo, and shared site_demo accounts (e.g. Clean Glass Mode `weather_glass_control`).
 * @param {Record<string, any> | null | undefined} user
 * @returns {boolean}
 */
export function hasStrictPremiumAccess(user) {
  if (!user || typeof user !== 'object') return false;
  const role = String(user.role || '').trim().toLowerCase();
  if (user.isSampleDemo || user.isSiteDemo || role === 'site_demo' || role === 'guest') {
    return false;
  }
  if (role === 'admin') return true;
  if (user.isPremium === true) return true;
  const tier = String(user.subscriptionTier ?? user.subscription_tier ?? '').trim().toLowerCase();
  return tier === 'premium' || tier === 'pro';
}

/**
 * Resolves feature metadata safely for any feature key.
 * @param {string | null | undefined} key
 */
export function getPremiumFeatureCopy(key) {
  if (key && Object.prototype.hasOwnProperty.call(PREMIUM_FEATURE_CATALOG, key)) {
    return PREMIUM_FEATURE_CATALOG[key];
  }
  return PREMIUM_FEATURE_CATALOG.general;
}

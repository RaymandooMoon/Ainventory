import { ACCOUNT_CHANGED } from '../shared/memberConfirmation.js';

export type LangCode = 'ko' | 'en';

const LANG_STORAGE_KEY = 'ainventory_lang';
const HANGUL_REGEX = /[\uAC00-\uD7A3\u3131-\u318E]/;

const CATALOG_GARMENT_KO_TO_EN: Record<string, string> = {};
let catalogLoadPromise: Promise<void> | null = null;

export function preloadCatalogTranslations(): Promise<void> {
  if (catalogLoadPromise) return catalogLoadPromise;
  catalogLoadPromise = Promise.all([
    import('../shared/seasonal120Catalog.js'),
    import('../shared/accessoryJewelryCatalog.js'),
    import('../shared/layered10Catalog.js'),
    import('../shared/luxuryStreetCatalog.js'),
  ])
    .then(([seasonalMod, accessoryMod, layeredMod, streetMod]) => {
      for (const item of seasonalMod.SEASONAL_120_CATALOG || []) {
        if (item.name && item.name_en) {
          CATALOG_GARMENT_KO_TO_EN[item.name] = item.name_en;
        }
      }
      for (const item of accessoryMod.ACCESSORY_JEWELRY_CATALOG_ALL || []) {
        if (item.name && item.name_en) {
          CATALOG_GARMENT_KO_TO_EN[item.name] = item.name_en;
        }
      }
      for (const item of layeredMod.LAYERED_10_CATALOG || []) {
        if (item.name && item.name_en) {
          CATALOG_GARMENT_KO_TO_EN[item.name] = item.name_en;
        }
      }
      for (const item of streetMod.LUXURY_STREET_CATALOG_ALL || []) {
        if (item.name && item.name_en) {
          CATALOG_GARMENT_KO_TO_EN[item.name] = item.name_en;
        }
        // Items renamed away from real product names keep translating under their old names.
        (item.legacy_names || []).forEach((legacy, idx) => {
          const legacyEn = item.legacy_names_en?.[idx];
          if (legacy && legacyEn) CATALOG_GARMENT_KO_TO_EN[legacy] = legacyEn;
        });
      }
    })
    .catch(() => {
      catalogLoadPromise = null;
    });
  return catalogLoadPromise;
}

export function syncDocumentLang(lang: string): LangCode {
  const next: LangCode = lang === 'en' ? 'en' : 'ko';
  if (next === 'en') {
    void preloadCatalogTranslations();
  }
  if (typeof document !== 'undefined') {
    document.documentElement.lang = next;
  }
  return next;
}

export function getStoredLang(): LangCode {
  try {
    if (typeof localStorage !== 'undefined') {
      const saved = localStorage.getItem(LANG_STORAGE_KEY);
      if (saved === 'en' || saved === 'ko') {
        return syncDocumentLang(saved);
      }
    }
  } catch {
    // ignore storage errors
  }
  return syncDocumentLang('ko');
}

export function setStoredLang(lang: string): LangCode {
  const next = syncDocumentLang(lang);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LANG_STORAGE_KEY, next);
    }
  } catch {
    // ignore
  }
  return next;
}

/**
 * Concise inline bilingual selector (`ko` vs `en`).
 */
export function tx(lang: string | undefined | null, ko: string, en: string): string {
  return lang === 'en' ? en : ko;
}

const KO_DICT = {
  brandTitle: 'A inventory',
  brandSub: '미니멀 디지털 옷장 & 스튜디오',
  brandSubtitle: '디지털 옷장 · 스튜디오',
  navWeather: '내일 날씨 코디',
  navShopping: '쇼핑 판독기',
  navShoppingBadge: '핵심',
  navWardrobe: '디지털 옷장',
  navStudio: '코디북 · 가상 피팅',
  navAnalytics: '캘린더 · CPW 리포트',
  navAdmin: '관리자 · 서버 관리',
  mobileWeather: '내일코디',
  mobileWardrobe: '옷장',
  mobileShopping: '쇼핑판독',
  mobileStudio: '코디북',
  mobileAnalytics: '인사이트',
  mobileReport: '인사이트',
  logout: '로그아웃',
  editProfileBtn: '사진 · 피부톤 · 체형 설정',
  profileBtn: '프로필',
  closetPersonal: '내 옷장',
  closetHusband: '남편 옷장',
  closetWife: '아내 옷장',
  closetAll: '전체 옷장',
  myClosetFallback: '나만의 디지털 옷장',
  loginTitle: '로그인',
  loginSubtitle: '미니멀 디지털 옷장 & 스마트 피팅 스튜디오',
  sampleDemoCta: '가입 없이 샘플 옷장 체험하기',
  emailPlaceholder: 'name@example.com',
  requestOtpBtn: '6자리 인증번호 받기',
  verifyOtpBtn: '인증번호 확인',
  privacyTermsLabel: '서비스 이용약관 및 개인정보 처리방침 동의',
  registerTitle: '이메일 인증 회원가입',
  verifyTitle: '이메일 인증 확인',
  loginTab: '로그인',
  registerTab: '회원가입',
  usernameLabel: '아이디',
  emailLabel: '이메일 주소',
  passwordLabel: '비밀번호',
  displayNameLabel: '이름 / 닉네임',
  loginSubmit: 'A inventory 시작하기',
  registerSubmit: '가입 및 인증 링크 발급',
  verifyNowBtn: '지금 즉시 이메일 인증 완료하기',
  verifiedBadge: 'SHA-256 이메일 인증 완료',
  closetSetupTitle: '나만의 디지털 옷장 이름 설정',
  closetSetupDesc: '최초 로그인을 환영합니다! 앞으로 사용할 기본 옷장의 이름을 입력해 주세요.',
  closetNameLabel: '옷장 이름',
  closetNamePlaceholder: '예: 민준의 미니멀 옷장, 수현의 캡슐 옷장',
  closetSetupSubmit: '옷장 생성 및 시작하기',
  closetSaveBtn: '옷장 저장 및 시작',
  hourlyForecastAria: '시간대별 예보',
  hourlyHourSuffix: '시',
  hourlyFeelsLike: '체감',
  hourlyRain: '비',
  hourlySourceOpenMeteo: '시간별 · Open-Meteo',
} as const;

export type I18nKey = keyof typeof KO_DICT;

const EN_DICT: Record<I18nKey, string> = {
  brandTitle: 'A inventory',
  brandSub: '미니멀 디지털 옷장 & 스튜디오',
  brandSubtitle: 'Digital Wardrobe · Studio',
  navWeather: 'Tomorrow Weather Look',
  navShopping: 'Shopping Checker',
  navShoppingBadge: 'CORE',
  navWardrobe: 'Digital Wardrobe',
  navStudio: 'Lookbook · Dress Me',
  navAnalytics: 'Calendar · CPW Report',
  navAdmin: 'Admin · Server',
  mobileWeather: 'Weather',
  mobileWardrobe: 'Closet',
  mobileShopping: 'Scan',
  mobileStudio: 'Studio',
  mobileAnalytics: 'Insights',
  mobileReport: 'Insights',
  logout: 'Sign Out',
  editProfileBtn: 'Photo, Skin Tone & Body Profile',
  profileBtn: 'Profile',
  closetPersonal: 'My Closet',
  closetHusband: 'Husband Closet',
  closetWife: 'Wife Closet',
  closetAll: 'All Closets',
  myClosetFallback: 'My Personal Closet',
  loginTitle: 'Sign In',
  loginSubtitle: 'Minimal Digital Wardrobe & Smart Fitting Studio',
  sampleDemoCta: 'Try Sample Closet Without Sign-Up',
  emailPlaceholder: 'name@example.com',
  requestOtpBtn: 'Send 6-Digit Code',
  verifyOtpBtn: 'Verify Code',
  privacyTermsLabel: 'Agree to Terms of Service & Privacy Policy',
  registerTitle: 'Email Verified Sign Up',
  verifyTitle: 'Email Verification',
  loginTab: 'Sign In',
  registerTab: 'Create Account',
  usernameLabel: 'Username',
  emailLabel: 'Email Address',
  passwordLabel: 'Password',
  displayNameLabel: 'Display Name',
  loginSubmit: 'Enter A inventory',
  registerSubmit: 'Register & Issue Verification Link',
  verifyNowBtn: 'Verify Email Account Now',
  verifiedBadge: 'SHA-256 Email Verified',
  closetSetupTitle: 'Name Your Personal Closet',
  closetSetupDesc:
    'Welcome to your first login! Give your personal digital wardrobe a signature name.',
  closetNameLabel: 'Closet Name',
  closetNamePlaceholder: 'e.g., Minimal Capsule Wardrobe',
  closetSetupSubmit: 'Save Closet & Continue',
  closetSaveBtn: 'Save Closet',
  hourlyForecastAria: 'Hourly forecast',
  hourlyHourSuffix: ':00',
  hourlyFeelsLike: 'Feels',
  hourlyRain: 'Rain',
  hourlySourceOpenMeteo: 'Hourly · Open-Meteo',
};

export const I18N_DICT: Readonly<Record<LangCode, Readonly<Record<I18nKey, string>>>> = {
  ko: KO_DICT,
  en: EN_DICT,
};

export function tr(lang: string = 'ko', key: string, fallback = ''): string {
  const resolvedLang: LangCode = lang === 'en' ? 'en' : 'ko';
  const table = I18N_DICT[resolvedLang] as Record<string, string>;
  const koTable = I18N_DICT.ko as Record<string, string>;
  if (Object.hasOwn(table, key)) return table[key];
  if (Object.hasOwn(koTable, key)) return koTable[key];
  return fallback || key;
}

// ============================================================================
// Dynamic Content Localization (Garments, Brands, Colors, Memos, Outfits, Logs)
// ============================================================================

const COLOR_KO_TO_EN: Readonly<Record<string, string>> = {
  '카키/올리브': 'Khaki Olive',
  '머스타드 골드': 'Mustard Gold',
  '버건디 와인': 'Burgundy Wine',
  '라벤더 그레이': 'Lavender Gray',
  '올리브 그린': 'Olive Green',
  '더스티 로즈': 'Dusty Rose',
  '코랄 피치': 'Coral Peach',
  스카이블루: 'Sky Blue',
  '스카이 블루': 'Sky Blue',
  테라코타: 'Terracotta',
  아이보리: 'Ivory',
  오트밀: 'Oatmeal',
  버건디: 'Burgundy',
  머스타드: 'Mustard',
  올리브: 'Olive',
  화이트: 'White',
  베이지: 'Beige',
  브라운: 'Brown',
  네이비: 'Navy',
  인디고: 'Indigo',
  그레이: 'Gray',
  차콜: 'Charcoal',
  블랙: 'Black',
  크림: 'Cream',
  카멜: 'Camel',
  카키: 'Khaki',
  코랄: 'Coral',
  코냑: 'Cognac',
  실버: 'Silver',
  골드: 'Gold',
  브론즈: 'Bronze',
  로즈골드: 'Rose Gold',
  '로즈 골드': 'Rose Gold',
  플래티넘: 'Platinum',
  진주: 'Pearl',
  오닉스: 'Onyx',
  '포레스트 그린': 'Forest Green',
  에스프레소: 'Espresso',
  토프: 'Taupe',
  샴페인: 'Champagne',
  '네이비/레드 체크': 'Navy/Red Check',
  '누드 베이지': 'Nude Beige',
  그린: 'Green',
  '화이트/블랙': 'White/Black',
  '차콜 블랙': 'Charcoal Black',
  '아이보리 화이트': 'Ivory White',
};

const COLOR_PREFIXES_SORTED = [...Object.keys(COLOR_KO_TO_EN)].sort((a, b) => b.length - a.length);

const EXACT_GARMENT_KO_TO_EN: Readonly<Record<string, string>> = {
  // Cyber-Noir Female Demo Showcase Closet Items (`server/db.js`)
  '블랙 크롭 레더 모토 라이더 자켓': 'Cropped Black Leather Moto Jacket',
  '블랙 버클 벨티드 플리츠 미니 스커트': 'Black Belted Pleated Mini Skirt',
  '블랙 플리츠 미니 스커트': 'Black Pleated Mini Skirt',
  '블랙 시어 싸이하이 스타킹': 'Black Sheer Thigh-High Stockings',
  '블랙 시어 더블밴드 오버니 스타킹': 'Black Sheer Double-Band Over-the-Knee Stockings',
  '블랙 청키 러그솔 레이스업 컴뱃 부츠': 'Black Chunky Lug-Sole Combat Boots',
  '블랙 플랫폼 레이스업 미드카프 워커 부츠': 'Black Platform Lace-Up Mid-Calf Walker Boots',
  '925 실버 레이어드 체인 초커 목걸이': '925 Silver Layered Chain Choker',
  // Sample closet & Sample capsule catalog (`server/db.js`, `server/api.js`, `standaloneFallback.ts`)
  '발수 코튼 개버딘 트렌치코트': 'Water-Repellent Cotton Gabardine Trench Coat',
  '발수 코튼 싱글 맥 트렌치코트': 'Water-Repellent Cotton Single Mac Trench Coat',
  '더블 페이스 캐시미어 테일러드 코트': 'Double-Faced Cashmere Tailored Coat',
  '더블 페이스 캐시미어 핸드메이드 코트': 'Double-Faced Cashmere Handmade Coat',
  '발마칸 캐시미어 롱코트': 'Balmacaan Cashmere Long Coat',
  '테일러드 버진 울 싱글 블레이저': 'Tailored Virgin Wool Single Blazer',
  '테일러드 버진 울 블레이저': 'Tailored Virgin Wool Blazer',
  '테일러드 싱글 울 블레이저': 'Tailored Single Wool Blazer',
  '파인 메리노 크루넥 니트': 'Fine Merino Crewneck Knit',
  '파인 메리노 울 크루넥 니트': 'Fine Merino Wool Crewneck Knit',
  '아이보리 메리노 크루넥 니트': 'Ivory Merino Crewneck Knit',
  '캐시미어 블렌드 라운드 스웨터': 'Cashmere-Blend Crewneck Sweater',
  '수피마 코튼 옥스포드 셔츠': 'Supima Cotton Oxford Shirt',
  '수피마 코튼 옥스포드 화이트 셔츠': 'Supima Cotton White Oxford Shirt',
  '크리스프 코튼 옥스포드 셔츠': 'Crisp Cotton Oxford Shirt',
  '크리스프 포플린 옥스포드 셔츠': 'Crisp Poplin Oxford Shirt',
  '오트밀 캐시미어 라운드 니트': 'Oatmeal Cashmere Crewneck Knit',
  '오트밀 캐시미어 터틀넥 니트': 'Oatmeal Cashmere Turtleneck Knit',
  '소프트 캐시미어 터틀넥 풀오버': 'Soft Cashmere Turtleneck Pullover',
  '릴랙스핏 포플린 화이트 셔츠': 'Relaxed-Fit White Poplin Shirt',
  '울 블렌드 원턱 와이드 슬랙스': 'Wool-Blend One-Tuck Wide Slacks',
  '차콜 테이퍼드 울 슬랙스': 'Charcoal Tapered Wool Slacks',
  '하이웨이스트 울 와이드 팬츠': 'High-Waisted Wool Wide Pants',
  '셀비지 스트레이트 데님': 'Selvedge Straight Denim',
  '셀비지 스트레이트 데님 팬츠': 'Selvedge Straight Denim Jeans',
  '셀비지 스트레이트 인디고 데님': 'Selvedge Straight Indigo Denim',
  '코튼 트윌 테이퍼드 치노 팬츠': 'Cotton Twill Tapered Chino Pants',
  '버뮤다 플리츠 하프 팬츠': 'Pleated Bermuda Shorts',
  '미니멀 레더 코트 스니커즈': 'Minimal Leather Court Sneakers',
  '미니멀 풀그레인 레더 코트 스니커즈': 'Minimal Full-Grain Leather Court Sneakers',
  '미니멀 화이트 레더 스니커즈': 'Minimal White Leather Sneakers',
  '미니멀 화이트 스웨이드 코트 스니커즈': 'Minimal White Suede Court Sneakers',
  '클린 화이트 레더 스니커즈': 'Clean White Leather Sneakers',
  '클래식 스무스 레더 페니 로퍼': 'Classic Smooth Leather Penny Loafers',
  '클래식 굿이어웰트 페니 로퍼': 'Classic Goodyear-Welted Penny Loafers',
  '발수 스무스 레더 첼시 부츠': 'Water-Repellent Smooth Leather Chelsea Boots',
  '블랙 레더 페니 로퍼': 'Black Leather Penny Loafers',
  '이탈리안 풀그레인 레더 서류가방': 'Italian Full-Grain Leather Briefcase',
  '페블 레더 미니멀 쇼퍼 토트백': 'Pebbled Leather Minimal Shopper Tote',
  '페블 레더 쇼퍼 토트백': 'Pebbled Leather Shopper Tote',
  '미니멀 레더 크로스 & 토트백': 'Minimal Leather Crossbody & Tote Bag',
  '코냑 새들 크로스백': 'Cognac Saddle Crossbody Bag',
  '퓨어 캐시미어 프린지 머플러': 'Pure Cashmere Fringed Scarf',
  '캐시미어 프린지 머플러': 'Cashmere Fringed Scarf',
  '울 니트 쁘띠 스카프': 'Wool Knit Petit Scarf',
  '실크 자카드 클래식 네이비 타이': 'Classic Silk Jacquard Navy Tie',
  '실크 자카드 클래식 타이': 'Classic Silk Jacquard Tie',
  '캐시미어 골지 비니': 'Cashmere Ribbed Beanie',
  '코튼 트윌 아틀리에 볼캡': 'Cotton Twill Atelier Ball Cap',
  '코튼 트윌 볼캡': 'Cotton Twill Ball Cap',
  '메리노 울 프렌치 베레모': 'Merino Wool French Beret',
  '나파 레더 캐시미어 라이닝 장갑': 'Nappa Leather Cashmere-Lined Gloves',
  '터치스크린 울 니트 글러브': 'Touchscreen Wool Knit Gloves',
  '메리노 울 골지 크루 삭스': 'Merino Wool Ribbed Crew Socks',
  '코마 코튼 데일리 앵클 삭스': 'Combed Cotton Daily Ankle Socks',
  '심리스 모달 에어 이너탑': 'Seamless Modal Air Base Top',
  '심리스 립 모달 발열 이너탑': 'Seamless Ribbed Modal Thermal Top',
  '수피마 코튼 에어 이너웨어': 'Supima Cotton Air Base Layer',
  '경량 올리브 퀼팅 라이너 자켓': 'Lightweight Olive Quilted Liner Jacket',
  '경량 퀼팅 유틸리티 자켓': 'Lightweight Quilted Utility Jacket',
  '클래식 벨티드 맥 코트': 'Classic Belted Mac Coat',
  '발수 개버딘 싱글 트렌치코트': 'Water-Repellent Gabardine Trench Coat',
  '구스다운 경량 스탠드넥 패딩': 'Lightweight Goose-Down Stand-Collar Puffer',
  '메리노 울 V넥 버튼 가디건': 'Merino Wool V-Neck Button Cardigan',
  '헤비웨이트 수피마 코튼 티셔츠': 'Heavyweight Supima Cotton T-Shirt',
  '프렌치 테리 세미오버 후드 스웨트': 'French Terry Relaxed Hoodie',
  '실크 크레이프 드레이프 셔츠': 'Silk Crepe Draped Shirt',
  '벨티드 미디 셔츠 원피스': 'Belted Midi Shirt Dress',
  '메리노 니트 롱 원피스': 'Merino Knit Maxi Dress',
  '스틸 케이스 레더 스트랩 드레스 워치': 'Steel-Case Leather Strap Dress Watch',
  '이탈리안 카프스킨 실버 버클 벨트': 'Italian Calfskin Silver-Buckle Belt',
  '아세테이트 아틀리에 아이웨어': 'Acetate Atelier Eyewear',
  '네이비 버진 울 코트': 'Navy Virgin Wool Coat',
  '매장 촬영 · 다크 네이비 크루넥 니트': 'In-Store Scan · Dark Navy Crewneck Knit',
  '매장 촬영 새 옷': 'In-Store Scanned Item',
  '오프라인 매장 촬영 아이템': 'In-Store Scanned Garment',
  '신규 등록 의류': 'New Garment',
  '새 아이템': 'New Garment',
  '수피마 코튼 헤비 크루넥 반팔 티셔츠': 'Supima Cotton Heavyweight Crewneck Tee',
  '스카이블루 코튼 옥스포드 버튼다운 셔츠': 'Sky Blue Cotton Oxford Button-Down Shirt',
  '차콜 파인 메리노 울 모크넥 풀오버': 'Charcoal Fine Merino Wool Mockneck Pullover',
  '오트밀 캐시미어 V넥 미드 레이어 가디건': 'Oatmeal Cashmere V-Neck Mid-Layer Cardigan',
  '차콜 울 테일러드 웨이스트코트 조끼': 'Charcoal Wool Tailored Waistcoat Vest',
  '샌드 베이지 메리노 케이블 니트 베스트': 'Sand Beige Merino Cable Knit Vest',
  '슬레이트 그레이 울 싱글 미드 블레이저': 'Slate Gray Wool Single Mid Blazer',
  '에스프레소 스웨이드 숏 미드 블루종 자켓': 'Espresso Suede Short Mid Blouson Jacket',
  '카멜 헤어 더블 브레스티드 오버코트': 'Camel Hair Double-Breasted Overcoat',
  '다크 네이비 버진 울 체스터필드 코트': 'Dark Navy Virgin Wool Chesterfield Coat',
  // Underwear, socks & sheer slip seeds (`server/db.js`)
  '힙합 로고 밴드 블랙 드로즈 언더웨어': 'Hip-Hop Logo-Band Black Boxer Briefs',
  '네이비 체크 우븐 코튼 트렁크 복서': 'Navy Check Woven Cotton Boxer Trunks',
  '누드 베이지 심리스 노라인 이너웨어 세트': 'Nude Beige Seamless No-Line Underwear Set',
  '제트 블랙 레이스 브라렛 & 브리프 세트': 'Jet Black Lace Bralette & Brief Set',
  '화이트 더블 스트라이프 스트릿 크루 삭스': 'White Double-Stripe Street Crew Socks',
  '차콜 블랙 시어 나일론 드레스 크루 삭스': 'Charcoal Black Sheer Nylon Dress Crew Socks',
  '화이트 시어 린넨 썸머 슬립 원피스': 'White Sheer Linen Summer Slip Dress',
  '누드 실리콘 심리스 누브라': 'Nude Silicone Seamless Adhesive Bra',
  '제트 블랙 레이저컷 심리스 T팬티': 'Jet Black Laser-Cut Seamless Thong',
  // Starter HD wardrobe catalog (`src/shared/starterStyleCatalog.js`)
  '도브 그레이 이탈리안 울 싱글 블레이저': 'Dove Grey Italian Wool Single Blazer',
  '미드나잇 네이비 테일러드 울 수트 블레이저': 'Midnight Navy Tailored Wool Suit Blazer',
  '스톤 베이지 개버딘 싱글 트렌치 코트': 'Stone Beige Gabardine Single Trench Coat',
  '화이트 이집트 코튼 포플린 드레스 셔츠': 'White Egyptian Cotton Poplin Dress Shirt',
  '미드나잇 네이비 파인 피케 폴로 셔츠': 'Midnight Navy Fine Cotton Pique Polo',
  '오트밀 브러시드 캐시미어 크루넥 니트': 'Oatmeal Brushed Cashmere Crewneck Knit',
  '아이보리 멀버리 실크 드레이프 블라우스': 'Ivory Mulberry Silk Draped Blouse',
  '차콜 울 원턱 테일러드 드레스 슬랙스': 'Charcoal Wool Single-Pleat Dress Slacks',
  '인디고 재패니즈 셀비지 스트레이트 데님': 'Indigo Japanese Selvedge Straight Denim',
  '차콜 파인 울 플리츠 미디 스커트': 'Charcoal Fine Wool Pleated Midi Skirt',
  '미드나잇 네이비 울 원턱 드레스 슬랙스': 'Midnight Navy Wool Single-Pleat Dress Slacks',
  '스톤 베이지 울 투턱 와이드 트라우저': 'Stone Beige Wool Double-Pleat Wide Trousers',
  '오프화이트 풀그레인 레더 코트 스니커즈': 'Off-White Full-Grain Leather Court Sneakers',
  '블랙 카프스킨 굿이어웰트 페니 로퍼': 'Black Calfskin Goodyear-Welted Penny Loafers',
};

const BRAND_KO_TO_EN: Readonly<Record<string, string>> = {
  'Valextra 무드': 'Valextra Style',
  'Polène 무드': 'Polène Style',
  'Johnstons of Elgin 무드': 'Johnstons of Elgin Style',
  '커먼프로젝트 무드': 'Common Projects Style',
  'TOTEME 무드': 'TOTEME Style',
  '무신사 스탠다드': 'Musinsa Standard',
  '폴로 랄프로렌': 'Polo Ralph Lauren',
  '유니클로 U': 'Uniqlo U',
  유니클로: 'Uniqlo',
  '리바이스 프리미엄': "Levi's Premium",
  리바이스: "Levi's",
  버윅: 'Berwick',
  '인디 브랜드': 'Indie Label',
};

const OUTFIT_TITLE_KO_TO_EN: Readonly<Record<string, string>> = {
  '단정한 간절기 트렌치 출근룩': 'Clean Mid-Season Trench Commute',
  '주말 미니멀 네이비 & 데님': 'Weekend Minimal Navy & Denim',
  '어텀 올리브 & 크림 산책룩': 'Autumn Olive & Cream Stroll',
  '간절기 캐시미어 코트 출근룩': 'Mid-Season Cashmere Coat Commute',
  '비 예보 대비 단정한 출근 코디': 'Rain-Ready Tailored Commute Look',
  '강풍 대비 방풍 아우터 출근 코디': 'Wind-Resistant Outerwear Office Look',
  '일교차 대응 깔끔한 오피스룩': 'Layered Smart Office Look',
  '바람 부는 날 포근한 레이어드 데일리룩': 'Cozy Windproof Layered Daily Look',
  '하루 종일 편안하고 정돈된 데일리룩': 'Effortless Refined Daily Look',
  '옷장 속 숨은 아이템을 깨우는 기분 전환룩': 'Fresh Wardrobe Rediscovery Look',
  '저장된 코디': 'Saved Outfit',
  '데일리 룩': 'Daily Look',
  데일리룩: 'Daily Look',
  출근룩: 'Office Look',
  '주말 데이트': 'Weekend Date',
  '실시간 내일 예보': 'Live Forecast',
  '선선한 가을 맑음': 'Crisp Clear',
  '강풍 부는 날': 'Windy',
  '비 오는 쌀쌀한 날': 'Cool Rain',
  '포근한 봄 · 초여름': 'Mild Spring',
  '영하권 겨울 칼바람': 'Freezing Cold',
};

const MEMO_KO_TO_EN: Readonly<Record<string, string>> = {
  '샘플 체험용 캡슐 아틀리에 아이템': 'Sample Atelier Capsule Item',
  '샘플 캡슐에서 가져온 아이템': 'Imported from Sample Capsule',
  '오프라인 쇼핑 판독 후 구매 등록': 'Added after In-Store Duplicate Check',
  '이탈리안 풀그레인 레더 비스포크 서류가방':
    'Bespoke Italian full-grain leather briefcase',
  '데일리로 들기 좋은 미니멀 페블 레더 쇼퍼 토트백':
    'Minimal pebbled leather shopper tote for everyday carry',
  '부드럽고 자연스럽게 떨어지는 퓨어 캐시미어 프린지 머플러':
    'Pure cashmere fringed scarf with soft natural drape',
  '간절기 출근 및 비 오는 날 주력 아우터 (생활 발수 코팅)':
    'Go-to mid-season commute & rainy-day outerwear (water-repellent finish)',
  '미팅 및 주말 레스토랑 외출용 미니멀 블레이저':
    'Minimal tailored blazer for meetings and dinner outings',
  '단품으로도 셔츠 레이어드용으로도 가장 손이 자주 가는 기본 니트':
    'Essential knit worn solo or layered over an Oxford shirt',
  '작년 세일 때 중복 구매해서 옷장 서랍에 잠자고 있는 니트':
    'Archive crewneck sweater kept as a backup layer',
  '사계절 내내 입는 에센셜 옥스포드 셔츠': 'All-season essential crisp cotton Oxford shirt',
  '추운 날 블레이저나 코트 이너로 착용': 'Warm base layer under blazers and winter coats',
  '구김이 적고 실루엣이 깔끔한 주력 슬랙스': 'Wrinkle-resistant tailored wide slacks',
  '주말 데일리 착용률 1위 청바지': 'Most-worn weekend selvedge straight denim',
  '앞코 스웨이드 소재라 비 오는 날은 피하는 편':
    'Suede toe cap — best reserved for dry weather',
  '비 오는 날이나 포멀 출근룩에 든든한 가죽 로퍼':
    'Reliable smooth leather loafers for formal commutes and rainy days',
  '가볍고 따뜻해서 산책 및 주말 마실용으로 최고':
    'Lightweight warm quilted liner for weekend walks',
  '남편 맥코트와 시밀러룩으로 입기 좋은 베이지 코트':
    'Classic belted beige mac coat for effortless tonal styling',
  '목 따가움 없는 포근한 오트밀 크림 니트': 'Ultra-soft itch-free oatmeal cashmere pullover',
  '단독 및 니트 레이어드 활용도 높은 셔츠': 'Versatile poplin shirt for solo wear or knit layering',
  '다리가 길어 보이는 차콜 와이드 슬랙스': 'Elongating high-waisted charcoal wool trousers',
  '어디에나 잘 어울리는 데일리 스니커즈': 'Clean white leather sneakers that pair with everything',
  '가볍게 동네 카페 외출': 'Neighborhood Cafe Outing',
  '아내와 성수동 쇼핑 데이트': 'Weekend Shopping Date in Seongsu',
  '발수 트렌치코트 덕분에 쾌적했던 출근길': 'Dry Commute in Water-Repellent Trench',
  '올림픽공원 산책 코디': 'Olympic Park Walk',
  '일교차 큰 날 실패 없는 베이지 트렌치 + 화이트 셔츠 + 차콜 슬랙스 조합':
    'Foolproof beige trench, white shirt, and charcoal slacks for transitional weather',
  '깔끔하고 편안한 주말 브런치 코디': 'Clean and relaxed weekend brunch outfit',
  '올리브 퀼팅 자켓에 포근한 크림 니트 매치': 'Olive quilted jacket paired with a cozy cream knit',
  '럭셔리 스트릿 · 힙합 캐주얼 캡슐 아이템': 'Luxury Street & Hip-Hop Capsule Item',
  '힙합 새깅 팬츠 스타일링에 최적화된 와이드 화이트 로고 밴드 남성 드로즈':
    "Men's boxer briefs with a wide white logo waistband designed for low-slung hip-hop styling",
  '스트릿·힙합 배기 데님 새깅 연출에 포인트가 되는 클래식 체크 우븐 트렁크':
    'Classic checked woven boxer trunks that accent baggy denim in a low-slung street fit',
  '얇은 화이트 원피스·린넨 슬립 착용 시 속옷선(VPL)과 비침을 최소화하는 레이저컷 심리스':
    'Laser-cut seamless underwear that minimizes visible panty lines and show-through under sheer white dresses and linen slips',
  '밝고 얇은 원피스/실크 스커트 착용 시 비침 및 레이스 라인(VPL) 시뮬레이션 확인용 블랙 레이스 세트':
    'Black lace set whose color and lace edges can show under light, thin dresses and silk skirts',
  '스니커즈·쇼츠·새깅 스트릿 코디와 매치하는 골지 화이트 스트라이프 크루 삭스':
    'Ribbed white striped crew socks made to pair with sneakers, shorts, and low-slung street looks',
  '로퍼·메리제인·드레스 슈즈에 은은한 시어 텍스처를 더하는 드레스 삭스':
    'Sheer nylon dress socks that add a subtle translucent finish to loafers, Mary Janes, and dress shoes',
  '얇은 화이트 린넨 원단으로 언더웨어 컬러·라인(VPL) 비침 시뮬레이션 테스트에 적합한 썸머 원피스':
    'Thin white linen summer slip dress that can show underwear color and lines',
  '오프숄더·슬립·백리스 원피스 착용 시 어깨끈과 등 밴드 노출을 없애주는 스킨톤 스트랩리스 접착 누브라':
    'Skin-tone strapless silicone adhesive bra for clean, strap-free wear under off-shoulder, slip, and backless dresses',
  '타이트한 스커트·슬립 원피스·레깅스 착용 시 힙 속옷선(VPL)을 완벽히 없애는 레이저컷 T팬티':
    'Laser-cut seamless thong that eliminates visible lines under fitted skirts, slip dresses, and leggings',
  '실버 크롬 지퍼와 크롭 실루엣의 매트 블랙 카프스킨 모토 라이더 자켓':
    'Matte black calfskin moto jacket with a cropped silhouette and silver chrome zippers',
  '하이웨이스트 구조적 나이프 플리츠 라인의 제트 블랙 울 트윌 미니 스커트':
    'High-waisted jet-black wool twill mini skirt tailored with structured knife pleats',
  '건메탈 핀 버클 레더 벨트와 날렵한 나이프 플리츠가 결합된 제트 블랙 미니 스커트':
    'Jet-black mini skirt pairing sharp knife pleats with a gunmetal pin-buckle leather belt',
  '매트 블랙 웰트 밴드와 30데니어 시어 텍스처의 싸이하이 오버니 스타킹':
    '30-denier sheer thigh-high stockings finished with a matte black welt band',
  '더블 웰트 커프와 40데니어 세미 시어 블랙 니트 텍스처의 오버니 스타킹':
    '40-denier semi-sheer black knit over-the-knee stockings with a double-welt cuff',
  '청키 러그솔 플랫폼과 미드카프 레이스업 실루엣의 매트 블랙 레더 컴뱃 부츠':
    'Matte black leather mid-calf lace-up combat boots set on a chunky lug-sole platform',
  '볼드 플랫폼 트랙솔과 하이 샤프트 레이스업 디테일의 옵시디언 카프스킨 워커 부츠':
    'Obsidian calfskin walker boots with a high lace-up shaft and bold platform track sole',
  '925 스털링 실버 더블 레이어드 체인 실루엣의 미니멀 초커 네크리스':
    'Minimal 925 sterling silver choker necklace in a double-layered chain silhouette',
};

const USER_NAME_KO_TO_EN: Readonly<Record<string, string>> = {
  남편: 'Husband',
  '남편 (준호)': 'Husband (Junho)',
  아내: 'Wife',
  '아내 (서연)': 'Wife (Seoyeon)',
  '관리자 (남편)': 'Admin',
  관리자: 'Admin',
  'Apple 사용자': 'Apple Member',
  사용자: 'Member',
  신규회원: 'Member',
  '사이트 데모': 'Site Demo',
  '모바일 E2E 테스터': 'Mobile E2E Tester',
};

const SEASON_KO_TO_EN: Readonly<Record<string, string>> = {
  봄: 'Spring',
  여름: 'Summer',
  가을: 'Autumn',
  겨울: 'Winter',
  '봄/가을': 'Spring/Autumn',
  사계절: 'All-Season',
};

const PERSONAL_COLOR_KO_TO_EN: Readonly<Record<string, string>> = {
  '봄 웜톤': 'Spring Warm',
  '여름 쿨톤': 'Summer Cool',
  '가을 웜톤': 'Autumn Warm',
  '겨울 쿨톤': 'Winter Cool',
  '봄 웜 라이트': 'Spring Warm Light',
  '봄 웜 브라이트': 'Spring Warm Bright',
  '봄 웜 트루': 'Spring Warm True',
  '여름 쿨 라이트': 'Summer Cool Light',
  '여름 쿨 뮤트': 'Summer Cool Mute',
  '여름 쿨 트루': 'Summer Cool True',
  '가을 웜 뮤트': 'Autumn Warm Mute',
  '가을 웜 딥': 'Autumn Warm Deep',
  '가을 웜 트루': 'Autumn Warm True',
  '겨울 쿨 브라이트': 'Winter Cool Bright',
  '겨울 쿨 딥': 'Winter Cool Deep',
  '겨울 쿨 다크': 'Winter Cool Dark',
  '겨울 쿨 트루': 'Winter Cool True',
};

// Ordered longest-first fashion & UI glossary for compositional Korean -> English translation
const FASHION_PHRASE_PAIRS: ReadonlyArray< readonly [string, string] > = [
  ['카키/올리브', 'Khaki Olive'],
  ['머스타드 골드', 'Mustard Gold'],
  ['버건디 와인', 'Burgundy Wine'],
  ['라벤더 그레이', 'Lavender Gray'],
  ['올리브 그린', 'Olive Green'],
  ['더스티 로즈', 'Dusty Rose'],
  ['코랄 피치', 'Coral Peach'],
  ['스카이블루', 'Sky Blue'],
  ['더블 페이스', 'Double-Faced'],
  ['풀그레인 레더', 'Full-Grain Leather'],
  ['이탈리안 카프스킨', 'Italian Calfskin'],
  ['이탈리안', 'Italian'],
  ['굿이어웰트', 'Goodyear-Welted'],
  ['스무스 레더', 'Smooth Leather'],
  ['나파 레더', 'Nappa Leather'],
  ['페블 레더', 'Pebbled Leather'],
  ['수피마 코튼', 'Supima Cotton'],
  ['코마 코튼', 'Combed Cotton'],
  ['코튼 트윌', 'Cotton Twill'],
  ['파인 메리노 울', 'Fine Merino Wool'],
  ['파인 메리노', 'Fine Merino'],
  ['메리노 울', 'Merino Wool'],
  ['버진 울', 'Virgin Wool'],
  ['울 블렌드', 'Wool-Blend'],
  ['캐시미어 블렌드', 'Cashmere-Blend'],
  ['퓨어 캐시미어', 'Pure Cashmere'],
  ['캐시미어 라이닝', 'Cashmere-Lined'],
  ['실크 크레이프', 'Silk Crepe'],
  ['실크 자카드', 'Silk Jacquard'],
  ['프렌치 테리', 'French Terry'],
  ['헤비웨이트', 'Heavyweight'],
  ['하프 팬츠', 'Shorts'],
  ['데님 팬츠', 'Denim Jeans'],
  ['치노 팬츠', 'Chino Pants'],
  ['와이드 슬랙스', 'Wide Slacks'],
  ['와이드 팬츠', 'Wide Pants'],
  ['셔츠 원피스', 'Shirt Dress'],
  ['롱 원피스', 'Maxi Dress'],
  ['크로스 & 토트백', 'Crossbody & Tote Bag'],
  ['쇼퍼 토트백', 'Shopper Tote'],
  ['드레스 워치', 'Dress Watch'],
  ['레더 스트랩', 'Leather Strap'],
  ['스틸 케이스', 'Steel-Case'],
  ['실버 버클', 'Silver-Buckle'],
  ['크루 삭스', 'Crew Socks'],
  ['앵클 삭스', 'Ankle Socks'],
  ['페니 로퍼', 'Penny Loafers'],
  ['첼시 부츠', 'Chelsea Boots'],
  ['코트 스니커즈', 'Court Sneakers'],
  ['스웨이드 코트', 'Suede Court'],
  ['트렌치코트', 'Trench Coat'],
  ['롱코트', 'Long Coat'],
  ['맥 코트', 'Mac Coat'],
  ['맥코트', 'Mac Coat'],
  ['오버코트', 'Overcoat'],
  ['핸드메이드', 'Handmade'],
  ['트렌치', 'Trench'],
  ['블레이저', 'Blazer'],
  ['가디건', 'Cardigan'],
  ['카디건', 'Cardigan'],
  ['풀오버', 'Pullover'],
  ['스웨터', 'Sweater'],
  ['스웨트', 'Sweatshirt'],
  ['맨투맨', 'Sweatshirt'],
  ['후드', 'Hoodie'],
  ['터틀넥', 'Turtleneck'],
  ['크루넥', 'Crewneck'],
  ['라운드', 'Crewneck'],
  ['스탠드넥', 'Stand-Collar'],
  ['하이웨이스트', 'High-Waisted'],
  ['세미오버', 'Relaxed'],
  ['릴랙스핏', 'Relaxed-Fit'],
  ['스트레이트', 'Straight'],
  ['테이퍼드', 'Tapered'],
  ['테일러드', 'Tailored'],
  ['싱글', 'Single'],
  ['원턱', 'One-Tuck'],
  ['플리츠', 'Pleated'],
  ['벨티드', 'Belted'],
  ['프린지', 'Fringed'],
  ['골지', 'Ribbed'],
  ['심리스', 'Seamless'],
  ['발열', 'Thermal'],
  ['발수', 'Water-Repellent'],
  ['방풍', 'Windproof'],
  ['경량', 'Lightweight'],
  ['구스다운', 'Goose-Down'],
  ['퀼팅', 'Quilted'],
  ['셀비지', 'Selvedge'],
  ['개버딘', 'Gabardine'],
  ['옥스포드', 'Oxford'],
  ['포플린', 'Poplin'],
  ['캐시미어', 'Cashmere'],
  ['메리노', 'Merino'],
  ['아세테이트', 'Acetate'],
  ['모달', 'Modal'],
  ['스웨이드', 'Suede'],
  ['실크', 'Silk'],
  ['린넨', 'Linen'],
  ['데님', 'Denim'],
  ['코튼', 'Cotton'],
  ['레더', 'Leather'],
  ['가죽', 'Leather'],
  ['나일론', 'Nylon'],
  ['울', 'Wool'],
  ['립', 'Ribbed'],
  ['서류가방', 'Briefcase'],
  ['브리프케이스', 'Briefcase'],
  ['크로스백', 'Crossbody Bag'],
  ['토트백', 'Tote Bag'],
  ['토트', 'Tote'],
  ['가방', 'Bag'],
  ['머플러', 'Scarf'],
  ['스카프', 'Scarf'],
  ['넥타이', 'Tie'],
  ['타이', 'Tie'],
  ['베레모', 'Beret'],
  ['버킷햇', 'Bucket Hat'],
  ['볼캡', 'Ball Cap'],
  ['비니', 'Beanie'],
  ['모자', 'Cap'],
  ['아이웨어', 'Eyewear'],
  ['선글라스', 'Sunglasses'],
  ['안경', 'Glasses'],
  ['워치', 'Watch'],
  ['시계', 'Watch'],
  ['벨트', 'Belt'],
  ['장갑', 'Gloves'],
  ['글러브', 'Gloves'],
  ['이너웨어', 'Base Layer'],
  ['이너탑', 'Base Top'],
  ['삭스', 'Socks'],
  ['양말', 'Socks'],
  ['스니커즈', 'Sneakers'],
  ['로퍼', 'Loafers'],
  ['부츠', 'Boots'],
  ['슈즈', 'Shoes'],
  ['신발', 'Shoes'],
  ['슬랙스', 'Slacks'],
  ['청바지', 'Jeans'],
  ['팬츠', 'Pants'],
  ['바지', 'Trousers'],
  ['스커트', 'Skirt'],
  ['쇼츠', 'Shorts'],
  ['버뮤다', 'Bermuda'],
  ['원피스', 'Dress'],
  ['티셔츠', 'T-Shirt'],
  ['블라우스', 'Blouse'],
  ['셔츠', 'Shirt'],
  ['니트', 'Knit'],
  ['패딩', 'Puffer'],
  ['자켓', 'Jacket'],
  ['재킷', 'Jacket'],
  ['라이너', 'Liner'],
  ['유틸리티', 'Utility'],
  ['코트', 'Coat'],
  ['아우터', 'Outerwear'],
  ['상의', 'Top'],
  ['하의', 'Bottoms'],
  ['액세서리', 'Accessory'],
  ['미니멀', 'Minimal'],
  ['클래식', 'Classic'],
  ['크리스프', 'Crisp'],
  ['소프트', 'Soft'],
  ['클린', 'Clean'],
  ['드레이프', 'Draped'],
  ['프렌치', 'French'],
  ['쁘띠', 'Petit'],
  ['미디', 'Midi'],
  ['아틀리에', 'Atelier'],
  ['터치스크린', 'Touchscreen'],
  ['브리즈', 'Breeze'],
  ['에어', 'Air'],
  ['버튼', 'Button'],
  ['새들', 'Saddle'],
  ['데일리', 'Daily'],
  ['출근룩', 'Office Look'],
  ['오피스룩', 'Office Look'],
  ['산책룩', 'Walk Look'],
  ['출근', 'Commute'],
  ['주말', 'Weekend'],
  ['코디', 'Look'],
  ['무드', 'Style'],
  ['테라코타', 'Terracotta'],
  ['아이보리', 'Ivory'],
  ['오트밀', 'Oatmeal'],
  ['버건디', 'Burgundy'],
  ['머스타드', 'Mustard'],
  ['올리브', 'Olive'],
  ['화이트', 'White'],
  ['베이지', 'Beige'],
  ['브라운', 'Brown'],
  ['네이비', 'Navy'],
  ['인디고', 'Indigo'],
  ['그레이', 'Gray'],
  ['차콜', 'Charcoal'],
  ['블랙', 'Black'],
  ['크림', 'Cream'],
  ['카멜', 'Camel'],
  ['카키', 'Khaki'],
  ['코랄', 'Coral'],
  ['코냑', 'Cognac'],
  ['서울 강남구 역삼동', 'Yeoksam-dong, Gangnam-gu'],
  ['서울 마포구 연남동', 'Yeonnam-dong, Mapo-gu'],
  ['서울 성동구 성수동', 'Seongsu-dong, Seongdong-gu'],
  ['서울 종로구 삼청동', 'Samcheong-dong, Jongno-gu'],
  ['서울 용산구 한남동', 'Hannam-dong, Yongsan-gu'],
  ['성남 분당구 정자동', 'Jeongja-dong, Bundang-gu'],
  ['부산 해운대구 우동', 'U-dong, Haeundae-gu'],
  ['제주 제주시 애월읍', 'Aewol-eup, Jeju'],
  ['서울 · 중구 명동', 'Seoul · Myeongdong, Jung-gu'],
  ['서울 중구 명동', 'Seoul · Myeongdong, Jung-gu'],
  ['서울', 'Seoul'],
  ['울산', 'Ulsan'],
  ['울릉도', 'Ulleungdo'],
  ['울진', 'Uljin'],
  ['분당', 'Bundang'],
  ['성남', 'Seongnam'],
  ['인천', 'Incheon'],
  ['송도', 'Songdo'],
  ['대전', 'Daejeon'],
  ['대구', 'Daegu'],
  ['부산', 'Busan'],
  ['제주', 'Jeju'],
  ['도쿄', 'Tokyo'],
  ['뉴욕', 'New York'],
  ['파리', 'Paris'],
  ['여름', 'Summer'],
  ['가을', 'Autumn'],
  ['겨울', 'Winter'],
  ['조끼', 'Vest'],
  ['베스트', 'Vest'],
  ['사이트 데모', 'Site Demo'],
];

// Longest first, so that '울' (wool) never eats the end of '서울' (Seoul)
const FASHION_PHRASES_LONGEST_FIRST = [...FASHION_PHRASE_PAIRS].sort(
  (a, b) => b[0].length - a[0].length
);

// Standard Revised Romanization of Korean (국어의 로마자 표기법) fallback for arbitrary proper nouns
const RR_INITIALS = [
  'g',
  'kk',
  'n',
  'd',
  'tt',
  'r',
  'm',
  'b',
  'pp',
  's',
  'ss',
  '',
  'j',
  'jj',
  'ch',
  'k',
  't',
  'p',
  'h',
];
const RR_MEDIALS = [
  'a',
  'ae',
  'ya',
  'yae',
  'eo',
  'e',
  'yeo',
  'ye',
  'o',
  'wa',
  'wae',
  'oe',
  'yo',
  'u',
  'wo',
  'we',
  'wi',
  'yu',
  'eu',
  'ui',
  'i',
];
const RR_FINALS = [
  '',
  'k',
  'k',
  'k',
  'n',
  'n',
  'n',
  't',
  'l',
  'k',
  'm',
  'p',
  'l',
  'l',
  'p',
  'l',
  'm',
  'p',
  'p',
  't',
  't',
  'ng',
  't',
  't',
  'k',
  't',
  'p',
  't',
];

function romanizeHangulWord(word: string): string {
  let out = '';
  for (let i = 0; i < word.length; i += 1) {
    const code = word.charCodeAt(i);
    if (code >= 0xac00 && code <= 0xd7a3) {
      const offset = code - 0xac00;
      const initial = Math.floor(offset / 588);
      const medial = Math.floor((offset % 588) / 28);
      const final = offset % 28;
      out += (RR_INITIALS[initial] ?? '') + (RR_MEDIALS[medial] ?? '') + (RR_FINALS[final] ?? '');
    } else if (code >= 0x3131 && code <= 0x318e) {
      // standalone jamo omitted cleanly
    } else {
      out += word[i];
    }
  }
  if (!out) return '';
  return out.charAt(0).toUpperCase() + out.slice(1);
}

function replaceKoreanPhrasesAndRomanize(raw: string): string {
  let text = raw;
  for (const [ko, en] of FASHION_PHRASES_LONGEST_FIRST) {
    if (!text.includes(ko)) continue;
    // A one-syllable word counts only at the start of a word ('겨울' is not wool)
    text =
      ko.length === 1
        ? text.replace(new RegExp(`(^|[^\\uAC00-\\uD7A3])${ko}`, 'g'), `$1 ${en} `)
        : text.split(ko).join(` ${en} `);
  }
  if (HANGUL_REGEX.test(text)) {
    text = text.replace(/[\uAC00-\uD7A3\u3131-\u318E]+/g, (match) => romanizeHangulWord(match));
  }
  return text.replace(/\s+/g, ' ').trim();
}

export function hasExactEnglishEntry(
  kind: 'garment' | 'color' | 'memo',
  value: string | undefined | null
): boolean {
  const raw = String(value ?? '').trim();
  if (!raw) return false;
  if (kind === 'garment') {
    return (
      Object.hasOwn(EXACT_GARMENT_KO_TO_EN, raw) || Object.hasOwn(CATALOG_GARMENT_KO_TO_EN, raw)
    );
  }
  if (kind === 'color') {
    return Object.hasOwn(COLOR_KO_TO_EN, raw);
  }
  return Object.hasOwn(MEMO_KO_TO_EN, raw);
}

export function localizeColorName(
  colorName: string | undefined | null,
  lang: string = 'ko'
): string {
  const raw = String(colorName ?? '').trim();
  if (!raw || lang !== 'en' || !HANGUL_REGEX.test(raw)) return raw;
  if (Object.hasOwn(COLOR_KO_TO_EN, raw)) {
    return COLOR_KO_TO_EN[raw];
  }
  return replaceKoreanPhrasesAndRomanize(raw);
}

export function localizeBrandName(
  brand: string | undefined | null,
  lang: string = 'ko'
): string {
  const raw = String(brand ?? '').trim();
  if (!raw || lang !== 'en' || !HANGUL_REGEX.test(raw)) return raw;
  if (Object.hasOwn(BRAND_KO_TO_EN, raw)) {
    return BRAND_KO_TO_EN[raw];
  }
  const moodStripped = raw.replace(/\s*무드$/, ' Style');
  if (!HANGUL_REGEX.test(moodStripped)) {
    return moodStripped.trim();
  }
  return replaceKoreanPhrasesAndRomanize(moodStripped);
}

export function localizeGarmentName(
  name: string | undefined | null,
  lang: string = 'ko'
): string {
  const raw = String(name ?? '').trim();
  if (!raw || lang !== 'en' || !HANGUL_REGEX.test(raw)) return raw;

  if (!catalogLoadPromise) {
    void preloadCatalogTranslations();
  }

  // 1. Exact seed/catalog match
  if (Object.hasOwn(EXACT_GARMENT_KO_TO_EN, raw)) {
    return EXACT_GARMENT_KO_TO_EN[raw];
  }
  if (Object.hasOwn(CATALOG_GARMENT_KO_TO_EN, raw)) {
    return CATALOG_GARMENT_KO_TO_EN[raw];
  }

  // 2. Statistical wardrobe generator pattern: `${swatch.name} ${tpl.nameKo}`
  for (const colorKo of COLOR_PREFIXES_SORTED) {
    if (raw.startsWith(`${colorKo} `)) {
      const rest = raw.slice(colorKo.length + 1).trim();
      const colorEn = COLOR_KO_TO_EN[colorKo];
      const exactRestEn =
        (Object.hasOwn(EXACT_GARMENT_KO_TO_EN, rest) && EXACT_GARMENT_KO_TO_EN[rest]) ||
        (Object.hasOwn(CATALOG_GARMENT_KO_TO_EN, rest) && CATALOG_GARMENT_KO_TO_EN[rest]);
      if (exactRestEn) {
        if (exactRestEn.toLowerCase().startsWith(colorEn.toLowerCase())) {
          return exactRestEn;
        }
        return `${colorEn} ${exactRestEn}`;
      }
      return `${colorEn} ${replaceKoreanPhrasesAndRomanize(rest)}`.replace(/\s+/g, ' ').trim();
    }
  }

  // 3. Phrase glossary + clean Romanization safety net
  return replaceKoreanPhrasesAndRomanize(raw);
}

/** English label for a garment: its own English name, or a translation of the Korean one. */
export function englishGarmentName(
  garment: { name?: string | null; name_en?: string | null } | null | undefined
): string {
  return localizeGarmentName(garment?.name_en || garment?.name, 'en');
}

export function localizeGarmentMemo(
  memo: string | undefined | null,
  lang: string = 'ko'
): string {
  const raw = String(memo ?? '').trim();
  if (!raw || lang !== 'en' || !HANGUL_REGEX.test(raw)) return raw;

  if (Object.hasOwn(MEMO_KO_TO_EN, raw)) {
    return MEMO_KO_TO_EN[raw];
  }

  // Statistical wardrobe curation note pattern:
  // `${ageGroup} 연령대 통계 벤치마크(${primarySeason}) & ${pcLabel} 퍼스널컬러 맞춤 큐레이션`
  const benchMatch = raw.match(
    /^(\S+)\s*연령대 통계 벤치마크\(([^)]+)\)\s*&\s*(.+?)\s*퍼스널컬러 맞춤 큐레이션$/
  );
  if (benchMatch) {
    const [, ageGroup, seasonKo, pcKo] = benchMatch;
    const seasonEn = SEASON_KO_TO_EN[seasonKo.trim()] || replaceKoreanPhrasesAndRomanize(seasonKo);
    const pcEn =
      PERSONAL_COLOR_KO_TO_EN[pcKo.trim()] || replaceKoreanPhrasesAndRomanize(pcKo.trim());
    return `Curated for ${ageGroup} ${seasonEn} Capsule & ${pcEn} Palette`;
  }

  return replaceKoreanPhrasesAndRomanize(raw);
}

export function localizeOutfitTitle(
  title: string | undefined | null,
  lang: string = 'ko'
): string {
  const raw = String(title ?? '').trim();
  if (!raw || lang !== 'en' || !HANGUL_REGEX.test(raw)) return raw;

  if (Object.hasOwn(OUTFIT_TITLE_KO_TO_EN, raw)) {
    return OUTFIT_TITLE_KO_TO_EN[raw];
  }

  const exactPhrase = FASHION_PHRASE_PAIRS.find(([ko]) => ko === raw);
  if (exactPhrase) return exactPhrase[1];

  // Compound garment look title (`Item A · Item B`)
  if (raw.includes(' · ')) {
    return raw
      .split(' · ')
      .map((part) => localizeGarmentName(part, 'en'))
      .join(' · ');
  }

  const cityTomorrowMatch = raw.match(/^(.+?)\s*내일 코디$/);
  if (cityTomorrowMatch) {
    const cityEn = replaceKoreanPhrasesAndRomanize(cityTomorrowMatch[1]);
    return `${cityEn} Tomorrow Look`;
  }

  const dailyTempMatch = raw.match(/^내일\s*(-?\d+°C)\s*일교차 대응 데일리룩$/);
  if (dailyTempMatch) {
    return `Tomorrow ${dailyTempMatch[1]} Layered Daily Look`;
  }

  return replaceKoreanPhrasesAndRomanize(raw);
}

export function localizeCalendarNote(
  note: string | undefined | null,
  lang: string = 'ko'
): string {
  const raw = String(note ?? '').trim();
  if (!raw || lang !== 'en' || !HANGUL_REGEX.test(raw)) return raw;

  if (Object.hasOwn(MEMO_KO_TO_EN, raw)) {
    return MEMO_KO_TO_EN[raw];
  }
  if (Object.hasOwn(OUTFIT_TITLE_KO_TO_EN, raw)) {
    return OUTFIT_TITLE_KO_TO_EN[raw];
  }

  // Tomorrow weather log format: `${labelTitle} (${min}°/${max}°)`
  const tempSuffixMatch = raw.match(/^(.+?)\s*(\(-?\d+°\/-?\d+°\))$/);
  if (tempSuffixMatch) {
    return `${localizeOutfitTitle(tempSuffixMatch[1], 'en')} ${tempSuffixMatch[2]}`;
  }

  return replaceKoreanPhrasesAndRomanize(raw);
}

export function localizeUserName(
  displayName: string | undefined | null,
  lang: string = 'ko'
): string {
  const raw = String(displayName ?? '').trim();
  if (!raw || lang !== 'en' || !HANGUL_REGEX.test(raw)) return raw;

  if (Object.hasOwn(USER_NAME_KO_TO_EN, raw)) {
    return USER_NAME_KO_TO_EN[raw];
  }
  return replaceKoreanPhrasesAndRomanize(raw);
}

const CLOSET_NAME_KO_TO_EN: Readonly<Record<string, string>> = {
  '남편의 사이버 아틀리에': "Husband's Cyber Atelier",
  '아내의 시그니처 옷장': "Wife's Signature Closet",
  '내 옷장': 'My Closet',
  '공유 옷장': 'Shared Closet',
  '샘플 옷장': 'Sample Closet',
  '부부 공유 옷장': 'Couple Shared Closet',
};

export function localizeClosetName(
  closetName: string | undefined | null,
  lang: string = 'ko'
): string {
  const raw = String(closetName ?? '').trim();
  if (!raw || lang !== 'en' || !HANGUL_REGEX.test(raw)) return raw;

  if (Object.hasOwn(CLOSET_NAME_KO_TO_EN, raw)) {
    return CLOSET_NAME_KO_TO_EN[raw];
  }
  const personalMatch = raw.match(/^(.+?)의\s*옷장$/);
  if (personalMatch) {
    return `${localizeUserName(personalMatch[1], 'en')}'s Closet`;
  }
  return replaceKoreanPhrasesAndRomanize(raw);
}

export function localizeSeason(
  season: string | undefined | null,
  lang: string = 'ko'
): string {
  const raw = String(season ?? '').trim();
  if (!raw || lang !== 'en' || !HANGUL_REGEX.test(raw)) return raw;
  if (Object.hasOwn(SEASON_KO_TO_EN, raw)) {
    return SEASON_KO_TO_EN[raw];
  }
  return replaceKoreanPhrasesAndRomanize(raw);
}

const API_ERROR_KO_TO_EN: Readonly<Record<string, string>> = {
  [ACCOUNT_CHANGED.error]: ACCOUNT_CHANGED.errorEn,
  '아이디(이메일) 또는 비밀번호가 올바르지 않습니다.': 'Invalid username/email or password.',
  '유효한 이메일 주소를 입력해 주세요.': 'Please enter a valid email address.',
  '아이디 또는 이메일을 입력해 주세요.': 'Please enter your username or email.',
  '해당 계정을 찾을 수 없습니다.': 'Account not found.',
  '이미 이메일 인증이 완료된 계정입니다.': 'Email is already verified.',
  '이미 사용 중인 아이디입니다.': 'Username is already taken.',
  '이미 가입된 이메일 주소입니다.': 'Email address is already registered.',
  '이메일 인증이 완료되지 않은 계정입니다. 먼저 이메일 인증을 완료해 주세요.':
    'Please complete email verification first.',
  '로그인이 필요합니다.': 'Sign-in required.',
  '옷 이름을 입력해 주세요.': 'Please enter an item name.',
  '아이템을 찾을 수 없습니다.': 'Item not found.',
  '코디 이름을 입력하고 의류를 선택해 주세요.': 'Please select items and enter an outfit name.',
  '기본 시스템 데모 계정은 삭제할 수 없습니다.': 'System demo accounts cannot be deleted.',
  '사이트 데모 계정은 비밀번호를 변경할 수 없습니다.': 'Site demo account password cannot be changed.',
  '현재 비밀번호를 입력해 주세요.': 'Please enter your current password.',
  '현재 비밀번호가 일치하지 않습니다.': 'Current password is incorrect.',
  '비밀번호는 6자 이상 128자 이하로 입력해 주세요.': 'Password must be 6–128 characters.',
  '새 비밀번호는 6자 이상 128자 이하로 입력해 주세요.': 'New password must be 6–128 characters.',
  '새 비밀번호는 현재 비밀번호와 다르게 설정해 주세요.':
    'New password must differ from current password.',
  '서버 내부 오류가 발생했습니다.': 'A temporary server error occurred. Please try again.',
  '정식 로그인 계정에서만 사용할 수 있는 기능입니다.': 'This feature requires a signed-in account.',
  '현재 계정의 권한으로는 이 작업을 수행할 수 없습니다.':
    'Your account does not have permission to perform this action.',
  '사이트 데모 권한에서는 조회·피팅 체험만 가능합니다.':
    'Site demo accounts are limited to read-only preview mode.',
  '사이트 데모 권한에서는 서버 프로필 설정을 변경할 수 없습니다.':
    'Site demo accounts cannot modify server profile settings.',
  '숫자 형식의 올바른 신장(cm)을 입력해 주세요. (100cm ~ 230cm)':
    'Please enter a valid height in cm (100 cm – 230 cm).',
  '입력 가능한 신장 범위(100cm ~ 230cm)를 벗어났습니다.':
    'Height must be between 100 cm and 230 cm.',
  "유효하지 않은 손잡이(handedness) 설정입니다. ('right' 또는 'left'만 허용)":
    "Invalid handedness value. Please choose 'right' or 'left'.",
  '서버 응답 시간이 초과되었습니다.': 'The server took too long to respond. Please try again.',
  '업스트림 API에 연결할 수 없습니다.': 'Unable to reach the server right now. Please try again.',
  '유일한 로그인 수단인 Google 계정은 연결을 해제할 수 없습니다.':
    'Cannot unlink Google while it is your only sign-in method.',
  '성별은 최초 확정 이후 변경할 수 없습니다.':
    'Gender cannot be changed once confirmed during setup.',
  '다른 사용자의 사고 싶은 옷에는 접근할 수 없습니다.':
    'You cannot access another user’s private wishlist.',
  '사고 싶은 옷이나 샘플 옷장은 공유할 수 없습니다. 내 옷장이나 공유 옷장을 선택해 주세요.':
    'Private wishlists and sample closets cannot be shared. Choose a personal or shared closet instead.',
  '올바른 이메일 주소를 입력해 주세요.': 'Please enter a valid email address.',
  '본인 이메일로는 초대할 수 없습니다.': 'You cannot send an invitation to your own email.',
  '해당 옷장에 초대할 권한이 없습니다.': 'You do not have permission to invite people to this closet.',
  '개인 위시 옷장은 공유할 수 없습니다.': 'Private wishlists cannot be shared.',
  '유효하지 않은 초대 링크입니다.': 'This invitation link is not valid.',
  '초대 링크를 찾을 수 없습니다.': 'Invitation link not found.',
  '이미 사용되었거나 취소된 초대 링크입니다.': 'This invitation link was already used or revoked.',
  '만료된 초대 링크입니다. 새 초대를 요청해 주세요.':
    'This invitation link has expired. Please request a new link.',
  '본인이 만든 초대는 수락할 수 없습니다.': 'You cannot accept your own invitation.',
  '이미 처리된 초대 링크입니다.': 'This invitation has already been processed.',
  '데모 계정으로는 공유 옷장 초대를 수락할 수 없습니다.':
    'Demo accounts cannot accept shared closet invitations.',
  '취소할 대기 초대를 찾을 수 없습니다.': 'Pending invitation not found.',
  '참여 중인 공유 옷장을 찾을 수 없습니다.': 'Shared closet not found.',
  '개인 옷장이나 위시 옷장은 나갈 수 없습니다.': 'You cannot leave your personal or wishlist closet.',
  '본인의 기본 옷장을 공유 중입니다. 다른 멤버를 먼저 내보낸 뒤 개인 옷장으로 되돌려 주세요.':
    'Remove other members first before returning your default closet to personal.',
  '옷장 관리자만 멤버를 내보낼 수 있습니다.': 'Only the closet owner can remove members.',
  '공유 옷장에서 나갔거나 권한이 바뀌어 저장하지 못했습니다.':
    'Not saved: you are no longer in this shared closet, or your role changed.',
  '사고 싶은 옷에 담긴 아이템만 구매 완료로 옮길 수 있습니다.':
    'Only items from your private wishlist can be moved as purchased.',
  '선택한 옷장에 옮길 권한이 없습니다.': 'You do not have permission to move items to that closet.',
  '사고 싶은 옷은 구매 완료 후 착용을 기록할 수 있습니다.':
    'Mark wishlist items as purchased before logging wears.',
  '사고 싶은 옷은 착용 캘린더에 기록할 수 없습니다.':
    'Wishlist items cannot be logged on your wear calendar.',
  '다른 사용자의 옷은 착용 캘린더에 기록할 수 없습니다.':
    "Other users' garments cannot be logged on your wear calendar.",
  '미래 날짜는 예정으로만 기록할 수 있어요.': 'Future dates can only be saved as planned.',
  '선택한 옷이나 코디를 사용할 수 없어요.': 'None of the selected items or outfit can be used.',
  '착용한 옷이나 코디를 1개 이상 선택해 주세요.': 'Please select at least one item or outfit.',
  '통계는 보유 중인 옷장 기준으로만 집계됩니다.':
    'Wardrobe analytics are calculated only for owned closets.',
  '유효하지 않은 의류 상태입니다.': 'Invalid garment status.',
  '삭제한 계정의 자료를 이 기기에서 지우는 중이에요. 잠시 후 다시 로그인해 주세요.':
    'This device is still clearing the deleted account. Please sign in again in a moment.',
  '지금은 연결할 수 없어요. 잠시 후 다시 시도해 주세요.':
    "Can't connect right now. Please try again shortly.",
  '계정이 삭제됐는지 확인하지 못했어요. 연결을 확인한 뒤 다시 시도해 주세요.':
    "Couldn't confirm that the account was deleted. Check your connection and try again.",
};

export function localizeApiMessage(
  message: string | undefined | null,
  lang: string = 'ko'
): string {
  const raw = String(message ?? '').trim();
  if (!raw || lang !== 'en' || !HANGUL_REGEX.test(raw)) return raw;
  if (Object.hasOwn(API_ERROR_KO_TO_EN, raw)) {
    return API_ERROR_KO_TO_EN[raw];
  }
  return 'Request could not be completed. Please try again.';
}

export function localizeMaterialLabel(
  fabricOrMaterial: string | undefined | null,
  lang: string = 'ko'
): string {
  const s = String(fabricOrMaterial ?? '').trim().toLowerCase();
  const isEn = lang === 'en';
  if (!s) return isEn ? 'Atelier' : '아틀리에';
  if (/18k.*yellow|yellow.*gold|gold|골드|금/.test(s) && !/rose|로즈/.test(s)) {
    return isEn ? '18K Gold' : '18K 골드';
  }
  if (/rose.*gold|로즈\s*골드/.test(s)) {
    return isEn ? 'Rose Gold' : '로즈골드';
  }
  if (/silver|925|실버|은/.test(s)) {
    return isEn ? '925 Silver' : '925 실버';
  }
  if (/bronze|brass|copper|브론즈|황동|구리|동/.test(s)) {
    return isEn ? 'Bronze' : '브론즈';
  }
  if (/platinum|titanium|플래티넘|백금|티타늄/.test(s)) {
    return isEn ? 'Platinum' : '플래티넘';
  }
  if (/pearl|onyx|진주|오닉스/.test(s)) {
    return isEn ? 'Pearl & Onyx' : '진주·오닉스';
  }
  if (/corduroy|코듀로이|골덴/.test(s)) {
    return isEn ? 'Corduroy' : '코듀로이';
  }
  if (/denim|데님/.test(s)) {
    return isEn ? 'Denim' : '데님';
  }
  if (/cashmere|캐시미어/.test(s)) {
    return isEn ? 'Cashmere' : '캐시미어';
  }
  if (/wool|merino|울/.test(s)) {
    return isEn ? 'Wool' : '울';
  }
  if (/knit|니트/.test(s)) {
    return isEn ? 'Knit' : '니트';
  }
  if (/fleece|플리스|기모/.test(s)) {
    return isEn ? 'Fleece' : '플리스';
  }
  if (/suede|nubuck|스웨이드/.test(s)) {
    return isEn ? 'Suede' : '스웨이드';
  }
  if (/leather|calf|nappa|가죽/.test(s)) {
    return isEn ? 'Leather' : '가죽';
  }
  if (/silk|satin|실크/.test(s)) {
    return isEn ? 'Silk' : '실크';
  }
  if (/linen|린넨/.test(s)) {
    return isEn ? 'Linen' : '린넨';
  }
  if (/cotton|면|코튼/.test(s)) {
    return isEn ? 'Cotton' : '코튼';
  }
  if (/nylon|gore|나일론/.test(s)) {
    return isEn ? 'Nylon' : '나일론';
  }
  if (/polyester|폴리/.test(s)) {
    return isEn ? 'Polyester' : '폴리';
  }
  if (/fabric|canvas|gabardine|패브릭/.test(s)) {
    return isEn ? 'Fabric' : '패브릭';
  }
  if (/silicone|실리콘/.test(s)) {
    return isEn ? 'Silicone' : '실리콘';
  }
  if (/microfiber|modal|마이크로화이버|모달/.test(s)) {
    return isEn ? 'Microfiber' : '마이크로화이버';
  }
  if (/lace|레이스/.test(s)) {
    return isEn ? 'Lace' : '레이스';
  }
  if (/acetate|horn/.test(s)) {
    return isEn ? 'Acetate' : '아세테이트';
  }
  if (isEn && HANGUL_REGEX.test(s)) {
    return replaceKoreanPhrasesAndRomanize(s);
  }
  return isEn ? 'Atelier' : '아틀리에';
}


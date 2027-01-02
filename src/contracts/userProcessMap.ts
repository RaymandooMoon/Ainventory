/**
 * src/contracts/userProcessMap.ts
 * ---------------------------------------------------------------------------
 * Single Source of Truth (SSOT) for iNVTRY's Executable User Process Map.
 *
 * Every user-facing capability across the entire service is registered here with:
 *   - Unique `UPM-ID` (implanted into Playwright E2E / API / Unit tests)
 *   - Explicit `entry` (start route, user action, DOM anchor)
 *   - `steps` (screens & API boundaries traversed)
 *   - Explicit `exit` (verified completion outcome, DOM anchor, API endpoints, telemetry)
 *   - `sourceFiles` (enables incremental `--grep` E2E execution via `npm run upm:affected`)
 *   - `coverage` (live links to actual E2E, API, and Unit test files)
 *
 * Sync & Verify:
 *   npm run upm:sync   -> regenerates docs/USER_PROCESS_MAP.md & docs/user-process-map.html
 *   npm run upm:check  -> validates selectors, files, implanted UPM-IDs, and zero-drift sync
 */

export type UserProcessDomainKey =
  | 'auth'
  | 'closet'
  | 'studio'
  | 'calendar'
  | 'stats'
  | 'care'
  | 'account'
  | 'ops';

export type UserProcessPriority = 'P0' | 'P1' | 'P2';
export type UserProcessActor = 'guest' | 'member' | 'pro' | 'admin';

export interface UserProcessDomainMeta {
  key: UserProcessDomainKey;
  code: string;
  labelKo: string;
  labelEn: string;
  routeHint: string;
}

export interface UserProcessJourney {
  id: string;
  domain: UserProcessDomainKey;
  priority: UserProcessPriority;
  titleKo: string;
  titleEn: string;
  actor: UserProcessActor;
  entry: {
    route: string;
    triggerLabelKo: string;
    selector?: string;
  };
  steps: readonly string[];
  exit: {
    outcomeKo: string;
    selector?: string;
    apiEndpoints?: readonly string[];
    telemetryEvent?: string;
  };
  sourceFiles: readonly string[];
  coverage: {
    e2e: readonly string[];
    api: readonly string[];
    unit: readonly string[];
  };
}

export const USER_PROCESS_DOMAINS: readonly UserProcessDomainMeta[] = Object.freeze([
  {
    key: 'auth',
    code: 'A',
    labelKo: '진입 · 인증 · 온보딩',
    labelEn: 'Entry, Auth & Onboarding',
    routeHint: '/app/login, /invite/:token',
  },
  {
    key: 'closet',
    code: 'B',
    labelKo: '내 옷장 · 의류 수집',
    labelEn: 'My Wardrobe & Acquisition',
    routeHint: '/closet, /item/:id',
  },
  {
    key: 'studio',
    code: 'C',
    labelKo: 'AI 피팅 스튜디오',
    labelEn: 'AI Fitting Studio',
    routeHint: '/, /minigame',
  },
  {
    key: 'calendar',
    code: 'D',
    labelKo: '캘린더 · 여행 패킹',
    labelEn: 'Wear Calendar & Packing',
    routeHint: '/calendar',
  },
  {
    key: 'stats',
    code: 'E',
    labelKo: '리포트 · 리셀 · 제휴',
    labelEn: 'Stats, Resale & Gap Shopping',
    routeHint: '/stats',
  },
  {
    key: 'care',
    code: 'F',
    labelKo: '의류 케어 · 데이터 백업',
    labelEn: 'Fabric Care & Data Archive',
    routeHint: '/closet -> Care, Account -> Archive',
  },
  {
    key: 'account',
    code: 'G',
    labelKo: '구독 · 계정 · 알림 · PIPA 삭제',
    labelEn: 'Pro Billing, Notifications & Account',
    routeHint: 'Account Settings Sheet',
  },
  {
    key: 'ops',
    code: 'H',
    labelKo: 'CBT 피드백 · 관리자',
    labelEn: 'CBT Feedback & Admin Console',
    routeHint: 'Floating Cloud, /admin, /dev, /dev-slice, /office-studio, /api/ops/*',
  },
]);

export const USER_PROCESS_MAP: readonly UserProcessJourney[] = Object.freeze([
  // ==================== A. 진입 · 인증 · 온보딩 (5) ====================
  {
    id: 'UPM-AUTH-01',
    domain: 'auth',
    priority: 'P0',
    titleKo: '이메일 OTP 인증 회원가입 · 로그인',
    titleEn: 'Email OTP Sign-Up & Sign-In',
    actor: 'guest',
    entry: {
      route: '/?auth=1',
      triggerLabelKo: '로그인 화면에서 이메일 인증 코드 발송 및 가입/로그인 제출',
    },
    steps: [
      'POST /api/auth/send-verification (6자리 OTP 발송 · 분산 레이트 리밋)',
      'POST /api/auth/register-email 또는 POST /api/auth/login',
      '인증 토큰 발급 및 스튜디오 포털 전환',
    ],
    exit: {
      outcomeKo: '인증 세션 저장 후 메인 스튜디오(/) 안착',
      apiEndpoints: ['POST /api/auth/send-verification', 'POST /api/auth/register-email', 'POST /api/auth/login'],
      telemetryEvent: 'signup',
    },
    sourceFiles: [
      'src/components/LoginView.jsx',
      'server/api.js',
      'server/cbtGateService.js',
      'server/routes/authEmailSignupRoutes.js',
      'server/routes/authLegacyAndLoginRoutes.js',
      'server/routes/authPasswordResetRoutes.js',
      'server/routes/authSessionAndUserStateRoutes.js',
    ],
    coverage: {
      e2e: ['tests/e2e/login-3d-silk.spec.ts', 'tests/e2e/mobile-flows.spec.ts'],
      api: [
        'tests/api/cbtAuthAndFeedback.test.ts',
        'tests/api/wave5LiveWiringAndLocks.test.ts',
        'tests/api/authEmailSignupBinding.test.ts',
        'tests/api/authPasswordResetRace.test.ts',
        'tests/api/wave3AuthBillingErasureHardening.test.ts',
      ],
      unit: ['tests/unit/p0FrontendFixes.test.ts'],
    },
  },
  {
    id: 'UPM-AUTH-02',
    domain: 'auth',
    priority: 'P0',
    titleKo: 'Google / Apple OAuth 소셜 로그인 및 네이티브 안전 브라우저',
    titleEn: 'Google & Apple OAuth Social Sign-In',
    actor: 'guest',
    entry: {
      route: '/?auth=1&stage=auth',
      triggerLabelKo: '로그인 화면(인트로 시작하기 통과 후)에서 Google 또는 Apple 계속하기 버튼 선택',
      selector: '#google-sign-in-btn',
    },
    steps: [
      '네이티브 앱은 @capacitor/browser(ASWebAuthenticationSession/Custom Tabs), 웹은 PKCE 리다이렉트',
      'GET /api/auth/google/start -> 콜백 JWKS 서명 검증 또는 POST /api/auth/apple',
      '사용자 계정 자동 연결 및 개인/위시 옷장 프로비저닝',
    ],
    exit: {
      outcomeKo: '소셜 계정 세션 발급 및 인증된 앱 메인 진입',
      apiEndpoints: ['GET /api/auth/google/start', 'POST /api/auth/apple'],
    },
    sourceFiles: [
      'src/components/LoginView.jsx',
      'src/utils/nativeBridge.ts',
      'server/googleOAuthService.js',
      'server/routes/authOAuthRoutes.js',
    ],
    coverage: {
      e2e: ['tests/e2e/user-process-map-journeys.spec.ts'],
      api: [
        'tests/api/googleAuth.test.ts',
        'tests/api/wave4PushScaleAndAuth.test.ts',
        'tests/api/wave2AuthOAuthAndProfileHardening.test.ts',
        'tests/api/wave3AuthBillingErasureHardening.test.ts',
      ],
      unit: [
        'tests/unit/googleOAuthService.test.ts',
        'tests/unit/wave4NativeAndSw.test.ts',
        'tests/unit/wave3SecurityAndBillingHardening.test.ts',
      ],
    },
  },
  {
    id: 'UPM-AUTH-03',
    domain: 'auth',
    priority: 'P1',
    titleKo: '데모 옷장 게스트 체험 및 RBAC 권한 가드',
    titleEn: 'Guest Demo Closet Showcase & RBAC Guard',
    actor: 'guest',
    entry: {
      route: '/',
      triggerLabelKo: '로그인 없이 데모 옷장 체험 진입 또는 ?demo_vton=1 진입',
    },
    steps: [
      '샘플/사이버펑크 데모 옷장 자동 로드',
      '쓰기/삭제 등 제한 액션 시도 시 권한 안내 시트(PermissionDeniedModal) 표시',
    ],
    exit: {
      outcomeKo: '로그인 장벽 없이 피팅·옷장 핵심 경험 제공 및 비인가 변경 차단',
      apiEndpoints: ['GET /api/garments'],
    },
    sourceFiles: [
      'src/App.jsx',
      'src/utils/accessControl.ts',
      'server/rbac.js',
      'server/routes/authLegacyAndLoginRoutes.js',
      'server/routes/authSessionAndUserStateRoutes.js',
    ],
    coverage: {
      e2e: ['tests/e2e/inclusive-isometric-vton.spec.ts', 'tests/e2e/mobile-flows.spec.ts'],
      api: [
        'tests/api/rbacSiteDemo.test.ts',
        'tests/api/wave3AuthBillingErasureHardening.test.ts',
      ],
      unit: ['tests/unit/demoVtonAccount.test.ts'],
    },
  },
  {
    id: 'UPM-AUTH-04',
    domain: 'auth',
    priority: 'P1',
    titleKo: '신규 회원 4단계 초기 온보딩 위자드',
    titleEn: '4-Step New Member Onboarding Wizard',
    actor: 'member',
    entry: {
      route: '/',
      triggerLabelKo: '최초 가입 직후 온보딩 게이트 자동 오픈',
      selector: '[data-onboarding-gate="true"]',
    },
    steps: [
      '1단계: 사진 촬영/수동 피부톤 선택',
      '2단계: 성별·연령대·키/몸무게 체형 입력',
      '3단계: 스타터 캡슐/직접 업로드/빈 옷장 선택',
      '4단계: 첫 가상 피팅 프리뷰([data-onboarding-live-preview="true"]) 완료 -> POST /api/auth/onboarding/complete',
    ],
    exit: {
      outcomeKo: 'onboardingCompleted=true 저장 후 온보딩 모달 종료 및 맞춤형 스튜디오 안착',
      apiEndpoints: ['POST /api/auth/onboarding/complete'],
      telemetryEvent: 'onboarding_complete',
    },
    sourceFiles: ['src/components/onboarding/OnboardingWizardModal.tsx', 'server/onboardingRoutes.js'],
    coverage: {
      e2e: ['tests/e2e/user-process-map-journeys.spec.ts'],
      api: ['tests/api/profileHandednessVton.test.ts'],
      unit: ['tests/unit/onboardingStarterCapsule.test.ts'],
    },
  },
  {
    id: 'UPM-AUTH-05',
    domain: 'auth',
    priority: 'P1',
    titleKo: '공유 옷장 초대 링크 수락 (/invite/:token)',
    titleEn: 'Shared Closet Invite Link Acceptance',
    actor: 'member',
    entry: {
      route: '/invite/:token',
      triggerLabelKo: '가족·파트너가 보낸 초대 링크 진입 (비로그인 시 이메일 가입 후 수락)',
      selector: '[data-invite-accept-btn="true"]',
    },
    steps: [
      'GET /api/closets/invitations/:token 초대 메타 조회 (비로그인 방문자는 [data-invite-email-signup-btn="true"] 경유)',
      '초대 수락 버튼 탭 -> POST /api/closets/invitations/:token/accept',
    ],
    exit: {
      outcomeKo: '공동 옷장 멤버 합류 완료 및 초대 오버레이 종료 후 옷장 스위처 반영',
      apiEndpoints: ['GET /api/closets/invitations/:token', 'POST /api/closets/invitations/:token/accept'],
    },
    sourceFiles: [
      'src/components/InviteLandingOverlay.tsx',
      'src/components/SharedClosetModal.tsx',
      'server/closetRoutes.js',
    ],
    coverage: {
      e2e: ['tests/e2e/user-process-map-journeys.spec.ts'],
      api: ['tests/api/sharedClosetAndWishlist.test.ts'],
      unit: ['tests/unit/appRouter.test.ts'],
    },
  },

  // ==================== B. 내 옷장 · 의류 수집 (12) ====================
  {
    id: 'UPM-CLOSET-01',
    domain: 'closet',
    priority: 'P0',
    titleKo: '앞·뒤 2장 촬영 AI 의류 등록 및 배경 정리',
    titleEn: '2-Photo AI Garment Registration & Cutout',
    actor: 'member',
    entry: {
      route: '/closet',
      triggerLabelKo: '내 옷장 (+) 의류 등록 버튼 선택',
    },
    steps: [
      '앞면·뒷면·세탁택 사진 선택 및 EXIF 제거/WebP 정규화',
      'Vision AI 분석 + 웹 공식 스펙 매칭 + 스튜디오 배경 정리',
      'POST /api/garments 저장 및 IndexedDB 오프라인 동기화',
    ],
    exit: {
      outcomeKo: '내 옷장 그리드에 신규 의류 카드 노출 및 상세 시트 연결',
      selector: '[data-garment-id]',
      apiEndpoints: ['POST /api/garments'],
      telemetryEvent: 'garment_added',
    },
    sourceFiles: [
      'src/components/AddGarmentModal.jsx',
      'src/services/cutoutService.ts',
      'server/garmentVisionService.js',
      'server/garmentMediaHelpers.js',
    ],
    coverage: {
      e2e: ['tests/e2e/garment-registration-flow.spec.ts', 'tests/e2e/mobile-flows.spec.ts'],
      api: ['tests/api/garmentMetadataCrud.test.ts'],
      unit: ['tests/unit/wave1CoreFixes.test.ts'],
    },
  },
  {
    id: 'UPM-CLOSET-02',
    domain: 'closet',
    priority: 'P1',
    titleKo: '일괄 다중 의류 업로드 (기존 사진 최대 10벌 큐)',
    titleEn: 'Batch Multi-Garment Upload (Existing Photos, Up to 10)',
    actor: 'member',
    entry: {
      route: '/closet',
      triggerLabelKo: '옷장 툴바 [일괄 등록] 버튼 탭',
      selector: '[data-batch-upload-btn="true"]',
    },
    steps: [
      'BatchGarmentUploadSheet([data-batch-upload-sheet="true"]) 오픈 및 저장 대상(내 옷장/위시리스트) 선택',
      '기존에 촬영해 둔 의류 사진 여러 장 동시 선택 -> 자동 배경 정리·메타 추론 큐 실행',
      '일괄 등록 제출 -> POST /api/garments(uploadSource: batch_existing_photo) 기본 등급 순차 저장 후 시트 자동 종료 (실물 인증·정가품 검사는 라이브 카메라 촬영 필요)',
    ],
    exit: {
      outcomeKo: '배치 시트 종료 및 신규 등록 의류 카드가 옷장 그리드에 반영',
      selector: '[data-garment-id]',
      apiEndpoints: ['POST /api/garments'],
      telemetryEvent: 'batch_upload_completed',
    },
    sourceFiles: ['src/components/BatchGarmentUploadSheet.tsx', 'src/components/WardrobeView.jsx'],
    coverage: {
      e2e: ['tests/e2e/user-process-map-journeys.spec.ts'],
      api: ['tests/api/wave1RetentionCore.test.ts'],
      unit: ['tests/unit/wave1CoreFixes.test.ts'],
    },
  },
  {
    id: 'UPM-CLOSET-03',
    domain: 'closet',
    priority: 'P1',
    titleKo: '공식 상품 URL · 바코드 · 스크린샷 조회 (위시리스트 기본 · 옷장 저장 시 실물/영수증 확인)',
    titleEn: 'Official Product URL, Barcode & Screenshot Import (Wishlist Default · Live Shot or Receipt for Closet)',
    actor: 'member',
    entry: {
      route: '/closet',
      triggerLabelKo: '의류 등록 시 공식 상품 정보로 등록(NewAcquisitionWizard) 선택',
      selector: '[data-acq-entry="new_acquisition"]',
    },
    steps: [
      '상품 URL·바코드·캡처 업로드 -> POST /api/garments/url-ingest, POST /api/garments/screenshot-ingest 또는 POST /api/garments/tag-inspect',
      '공식 브랜드·가격·실측 메타 확인 후 기본 위시리스트(미보유) 저장 또는 라이브 카메라 1회 실물 촬영(pop1) / 구매 영수증 첨부로 내 옷장 직접 저장(POST /api/garments)',
      '위시리스트 보관 아이템을 내 옷장으로 승격(POST /api/garments/:id/promote-to-closet)할 때도 라이브 1회 실물 촬영 또는 구매 영수증 검증 필수이며, 공유 옷장으로 옮길 때 함께 옮겨질 코디가 있으면 먼저 나만 볼지 함께 옮길지 물어봄',
    ],
    exit: {
      outcomeKo: '공식 메타데이터가 잠금 보존된 의류 레코드 생성 및 그리드 반영',
      selector: '[data-garment-id]',
      apiEndpoints: [
        'POST /api/garments/url-ingest',
        'POST /api/garments/screenshot-ingest',
        'POST /api/garments/tag-inspect',
        'POST /api/garments',
        'POST /api/garments/:id/promote-to-closet',
      ],
    },
    sourceFiles: [
      'src/components/NewAcquisitionWizard.jsx',
      'src/components/ItemDetailSheet.jsx',
      'server/officialAcquisitionService.js',
      'server/possessionAntiSpoofService.js',
    ],
    coverage: {
      e2e: ['tests/e2e/user-process-map-journeys.spec.ts'],
      api: ['tests/api/wave1RetentionCore.test.ts', 'tests/api/sharedClosetAndWishlist.test.ts'],
      unit: ['tests/unit/garmentAcquisition.test.ts'],
    },
  },
  {
    id: 'UPM-CLOSET-04',
    domain: 'closet',
    priority: 'P0',
    titleKo: '오프라인 매장 빠른 중복 판독 · 패스 절약 기록',
    titleEn: 'In-Store Quick Duplicate Check & Savings',
    actor: 'member',
    entry: {
      route: '/closet',
      triggerLabelKo: '옷장 상단 [매장 중복 확인] 버튼 탭',
      selector: '[data-store-quick-check-btn="true"]',
    },
    steps: [
      'StoreQuickCheckModal 오픈 -> 매장 옷 사진/앨범 선택 또는 최근 판독 이력 조회',
      'POST /api/shopping/analyze 보유 옷장 유사도·공동 옷장 파트너 인사이트 판정 및 A2UI 1.0 CPW/XP·비교 아코디언([data-store-check-editorial-brief="true"]) 표시',
      '패스(POST /api/shopping/decision 절약 기록) 또는 위시리스트 저장 / 스튜디오 즉시 입어보기',
    ],
    exit: {
      outcomeKo: '중복 판독 모달·A2UI 1.0 비교 브리프·이력 패널 정상 동작 및 절약액 통계 반영',
      selector: '[data-store-quick-check-modal="true"]',
      apiEndpoints: ['POST /api/shopping/analyze', 'POST /api/shopping/decision'],
      telemetryEvent: 'store_check_completed',
    },
    sourceFiles: [
      'src/components/StoreQuickCheckModal.tsx',
      'src/components/shopping/StoreQuickCheckA2uiAccordion.tsx',
      'src/components/WardrobeView.jsx',
      'src/services/a2uiDecisionSurfaces.ts',
      'src/styles/a2uiEditorialDecision.css',
      'src/a2ui/A2uiSurfaceRenderer.tsx',
      'src/a2ui/AtelierCatalog.tsx',
      'src/a2ui/AtelierOpsCards.tsx',
      'src/a2ui/a2uiCatalogSpec.ts',
      'src/a2ui/a2uiValidator.ts',
      'server/a2uiDecisionBuilder.js',
      'server/routes/shoppingRoutes.js',
      'server/engine.js',
    ],
    coverage: {
      e2e: ['tests/e2e/user-process-map-journeys.spec.ts', 'tests/e2e/a2ui-wave3-decision-sheets.spec.ts'],
      api: ['tests/api/wave1RetentionCore.test.ts', 'tests/api/a2uiWave3DecisionApi.test.ts'],
      unit: [
        'tests/unit/storeQuickCheck.test.ts',
        'tests/unit/wave1CoreFixes.test.ts',
        'tests/unit/a2uiWave3DecisionSurfaces.test.ts',
      ],
    },
  },
  {
    id: 'UPM-CLOSET-05',
    domain: 'closet',
    priority: 'P0',
    titleKo: '의류 상세 조회 · 정보 수정 · 삭제 (/item/:id)',
    titleEn: 'Garment Detail Inspection, Edit & Delete',
    actor: 'member',
    entry: {
      route: '/closet',
      triggerLabelKo: '옷장 그리드에서 의류 카드 탭',
      selector: '[data-garment-id]',
    },
    steps: [
      '/item/:id 상세 시트 오픈 (앞면/뒷면/원본 전환, CPW, 관리 방법 확인)',
      '메타데이터 수정(PATCH /api/garments/:id) 또는 삭제(DELETE /api/garments/:id)',
    ],
    exit: {
      outcomeKo: '수정 사항 즉시 반영 또는 삭제 후 그리드에서 제거',
      apiEndpoints: ['PATCH /api/garments/:id', 'DELETE /api/garments/:id'],
    },
    sourceFiles: [
      'src/components/ItemDetailSheet.jsx',
      'src/components/WardrobeView.jsx',
      'server/garmentMediaHelpers.js',
      'server/routes/authSessionAndUserStateRoutes.js',
    ],
    coverage: {
      e2e: ['tests/e2e/mobile-flows.spec.ts', 'tests/e2e/garment-registration-flow.spec.ts'],
      api: [
        'tests/api/garmentMetadataCrud.test.ts',
        'tests/api/wave3AuthBillingErasureHardening.test.ts',
      ],
      unit: ['tests/unit/garmentMetadataEngine.test.ts'],
    },
  },
  {
    id: 'UPM-CLOSET-06',
    domain: 'closet',
    priority: 'P1',
    titleKo: '개인 · 공동 옷장 전환 및 가족·파트너 초대 관리',
    titleEn: 'Owned & Shared Closet Switcher and Invitations',
    actor: 'member',
    entry: {
      route: '/closet',
      triggerLabelKo: '내 옷장 헤더 옷장 전환 드롭다운 또는 공동 옷장 공유 버튼 탭',
      selector: '[data-open-shared-closet-btn="true"]',
    },
    steps: [
      '헤더 옷장 전환 드롭다운([data-closet-switcher-btn="true"])으로 개인 보유 옷장과 공동 옷장 간 전환 및 소유자별 필터([data-owner-filter-chip]) 적용',
      '공동 옷장 공유 버튼([data-open-shared-closet-btn="true"])으로 SharedClosetModal 오픈 -> 초대 링크 생성([data-invite-mode="invite"]) 또는 옷장 합치기([data-invite-mode="merge"]) 실행',
    ],
    exit: {
      outcomeKo: '개인 보유 옷장 및 공동 옷장 전환·초대 링크 발급·멤버 동기화 완료',
      apiEndpoints: ['GET /api/closets', 'POST /api/closets/invitations'],
    },
    sourceFiles: [
      'src/components/WardrobeView.jsx',
      'src/components/ClosetSwitcherDropdown.tsx',
      'src/components/SharedClosetModal.tsx',
      'server/closetRoutes.js',
    ],
    coverage: {
      e2e: ['tests/e2e/user-process-map-journeys.spec.ts'],
      api: ['tests/api/sharedClosetAndWishlist.test.ts'],
      unit: ['tests/unit/closetService.test.ts'],
    },
  },
  {
    id: 'UPM-CLOSET-07',
    domain: 'closet',
    priority: 'P1',
    titleKo: '라이브 카메라 실물 소유 인증 · 인벤토리 등급(Rarity) 필터',
    titleEn: 'Live Camera Proof of Physical Possession & Inventory Rarity',
    actor: 'member',
    entry: {
      route: '/closet',
      triggerLabelKo: '내 옷장 등급 필터·의류 등록 라이브 촬영 또는 상세 시트 [라이브 실물 인증] 버튼 탭',
      selector: '[data-rarity-filter-bar="true"]',
    },
    steps: [
      '내 옷장 인벤토리 등급 필터([data-rarity-filter]) 및 1px 메탈릭 헤어라인 카드([data-inventory-grade]) 탐색',
      '의류 등록([data-live-front-camera-btn="true"]) 또는 상세 시트([data-verify-possession-btn="true"])에서 LivePossessionCamera([data-live-possession-camera="true"]) 오픈',
      'POST /api/capture-proof/sessions 챌린지 발급 -> 2프레임 실측 모션·자이로 텔레메트리 촬영([data-live-camera-shutter="true"]) -> POST /api/capture-proof/verify 서버 안티스푸핑 및 단발성 pop1 토큰 검증 (가상카메라·정지프레임·모니터 재촬영·갤러리 업로드 차단)',
      'POST /api/garments/:id/verify-possession 실물 인증 적용 -> 매직(사파이어) 등급 승급, 카테고리별 가격 분위수(GET /api/inventory/benchmarks) 반영 및 +40 XP 지급',
    ],
    exit: {
      outcomeKo: '실물 소유 인증 완료(possession_verified=true) 및 인벤토리 등급 프레임([data-inventory-grade="magic"])·필터 반영',
      selector: '[data-inventory-grade="magic"]',
      apiEndpoints: [
        'POST /api/capture-proof/sessions',
        'POST /api/capture-proof/verify',
        'POST /api/garments/:id/verify-possession',
        'GET /api/inventory/benchmarks',
      ],
    },
    sourceFiles: [
      'src/components/camera/LivePossessionCamera.tsx',
      'src/components/AddGarmentModal.jsx',
      'src/components/ItemDetailSheet.jsx',
      'src/components/WardrobeView.jsx',
      'src/services/possessionCaptureService.ts',
      'src/shared/inventoryRarityEngine.js',
      'server/phase1Router.js',
      'server/possessionProofService.js',
      'server/possessionAntiSpoofService.js',
    ],
    coverage: {
      e2e: ['tests/e2e/user-process-map-journeys.spec.ts'],
      api: ['tests/api/phase1PossessionAndProgression.test.ts'],
      unit: ['tests/unit/inventoryRarityAndProgression.test.ts'],
    },
  },
  {
    id: 'UPM-CLOSET-08',
    domain: 'closet',
    priority: 'P1',
    titleKo: '아틀리에 마스터리 레벨업(Lv.1–99) · 3계열 스킬트리',
    titleEn: 'Atelier Mastery Level-Up (Lv.1–99) & 3-Branch Skill Tree',
    actor: 'member',
    entry: {
      route: '/closet',
      triggerLabelKo: '내 옷장 상단 [Lv.X · SP] 마스터리 배지 또는 레벨업 토스트 [스킬트리] 버튼 탭',
      selector: '[data-atelier-mastery-trigger="true"]',
    },
    steps: [
      'GET /api/progression 현재 레벨(Lv.1–99)·누적 XP·잔여 SP·해금 칭호 조회',
      'AtelierMasterySheet([data-atelier-mastery-sheet="true"]) 오픈 -> 3계열(큐레이터·아키비스트·이코노미스트) 12개 스킬 노드([data-skill-node]) 탐색',
      'POST /api/progression/skills/allocate 1 SP 투자([data-skill-allocate-btn="true"]) · 선행 티어 검증 및 패시브 퍽 활성화',
      'PATCH /api/progression/title 해금 칭호 변경 및 POST /api/progression/skills/respec 50 i 스킬 초기화([data-skill-respec-btn="true"])',
    ],
    exit: {
      outcomeKo: '아틀리에 마스터리 시트에서 스킬 해금·칭호 변경·초기화가 서버와 실시간 동기화됨',
      selector: '[data-atelier-mastery-sheet="true"]',
      apiEndpoints: [
        'GET /api/progression',
        'POST /api/progression/skills/allocate',
        'POST /api/progression/skills/respec',
        'PATCH /api/progression/title',
      ],
    },
    sourceFiles: [
      'src/components/progression/AtelierMasterySheet.tsx',
      'src/components/progression/LevelUpToast.tsx',
      'src/components/WardrobeView.jsx',
      'src/services/possessionCaptureService.ts',
      'src/shared/progressionEngine.js',
      'server/phase1Router.js',
      'server/progressionService.js',
    ],
    coverage: {
      e2e: ['tests/e2e/user-process-map-journeys.spec.ts'],
      api: ['tests/api/phase1PossessionAndProgression.test.ts'],
      unit: ['tests/unit/inventoryRarityAndProgression.test.ts'],
    },
  },
  {
    id: 'UPM-AI-01',
    domain: 'closet',
    priority: 'P1',
    titleKo: 'Always-On 옷장 AI 채팅 & OpenRouter 1클릭 PKCE 연결',
    titleEn: 'Always-On Closet AI Chat & OpenRouter 1-Click PKCE',
    actor: 'member',
    entry: {
      route: '/closet',
      triggerLabelKo: '하단 탭바 Stats 오른쪽 [AI] 버튼([data-bottom-ai-chat-btn="true"]) 또는 내 옷장 상단 [옷장 AI] 버튼 탭',
      selector: '[data-closet-ai-trigger="true"]',
    },
    steps: [
      '어느 탭에서나 Stats 맨 오른쪽 [AI] 버튼([data-bottom-ai-chat-btn="true"]) 또는 내 옷장 [옷장 AI] 버튼 탭 -> AlwaysOnClosetAiSheet([data-closet-ai-sheet="true"]) 오픈 -> GET /api/ai/status 및 GET /api/ai/closet-chat/sessions 로드',
      '빠른 추천 칩 또는 질문 입력([data-closet-ai-input="true"]) -> POST /api/ai/closet-chat/stream(SSE text/event-stream · status -> a2ui -> done · X-A2UI-Catalog 헤더, JSON 폴백 POST /api/ai/closet-chat) 실행 -> A2uiSurfaceRenderer([data-a2ui-renderer="v1.0"])가 Polished Variant A 2x2 AtelierOutfitCard(개별 퀵스왑 ⇄ · 스튜디오 멀티 피팅 equipOutfitInStudio · 코디 저장 · 오늘 착용 기록), DuplicateVerdictCard 및 입력창 위 고정 보정 칩 레일([data-closet-ai-refinement-rail="true"]) 렌더링',
      '헤더 [기록] 버튼([data-closet-ai-history-toggle="true"]) -> 과거 대화 목록 확인 · GET /api/ai/closet-chat/sessions/:sessionId로 a2ui_messages_json 포함 이전 대화·A2UI 서피스 복원 및 이어쓰기 · DELETE /api/ai/closet-chat/sessions/:sessionId로 개별 삭제 · [새 대화]([data-closet-ai-new-chat="true"]) 시작',
      '계정 설정 AiConnectorSettingsPanel([data-ai-connector-panel="true"])에서 OpenRouter 1클릭 PKCE 시작(POST /api/ai/openrouter/start) -> 코드 교환·AES-256-GCM 암호화 저장(POST /api/ai/openrouter/exchange) -> 모델 변경(PATCH /api/ai/openrouter/model) · 연결 해제(DELETE /api/ai/openrouter)',
    ],
    exit: {
      outcomeKo: '하단 독 [AI] 버튼으로 옷장 AI를 열어 POST /api/ai/closet-chat/stream A2UI 1.0 선언형 서피스(Polished Variant A 2x2 AtelierOutfitCard 퀵스왑 ⇄·스튜디오 멀티 피팅 equipOutfitInStudio·코디 저장·착용 기록, DuplicateVerdictCard, 고정 보정 칩 [data-closet-ai-refinement-rail="true"])를 스트리밍하고, a2ui_messages_json 세션 저장·복원 및 OpenRouter PKCE 대화가 가능',
      selector: '[data-closet-ai-sheet="true"]',
      apiEndpoints: [
        'GET /api/ai/status',
        'POST /api/ai/openrouter/start',
        'POST /api/ai/openrouter/exchange',
        'PATCH /api/ai/openrouter/model',
        'DELETE /api/ai/openrouter',
        'POST /api/ai/closet-chat',
        'POST /api/ai/closet-chat/stream',
        'GET /api/ai/closet-chat/sessions',
        'GET /api/ai/closet-chat/sessions/:sessionId',
        'DELETE /api/ai/closet-chat/sessions/:sessionId',
      ],
    },
    sourceFiles: [
      'src/components/ui/BottomTabBar.tsx',
      'src/components/WardrobeView.jsx',
      'src/components/ai/AlwaysOnClosetAiSheet.tsx',
      'src/components/ai/ClosetAiHistoryPanel.tsx',
      'src/components/ai/ClosetAiMessageStream.tsx',
      'src/components/ai/ClosetAiSheetChrome.tsx',
      'src/components/ai/closetAiA2uiActions.ts',
      'src/components/ai/AiConnectorSettingsPanel.tsx',
      'src/components/AccountSettingsSheet.jsx',
      'src/a2ui/A2uiSurfaceRenderer.tsx',
      'src/a2ui/AtelierCatalog.tsx',
      'src/styles/a2uiAtelier.css',
      'src/services/alwaysOnAiService.ts',
      'src/services/closetAiHistoryStore.ts',
      'server/phase2Router.js',
      'server/a2uiClosetBuilder.js',
      'server/aiCredentialService.js',
      'server/closetAiChatService.js',
      'server/closetAiHistoryRepository.js',
    ],
    coverage: {
      e2e: ['tests/e2e/user-process-map-journeys.spec.ts'],
      api: [
        'tests/api/phase2AlwaysOnAiAndMcp.test.ts',
        'tests/api/a2uiWave1StreamAndPersistence.test.ts',
      ],
      unit: [
        'tests/unit/phase2AlwaysOnAiAndMcp.test.ts',
        'tests/unit/closetAiChatHistoryAndDock.test.ts',
        'tests/unit/a2uiWave1ClosetSurface.test.ts',
      ],
    },
  },
  {
    id: 'UPM-AUTHGUARD-01',
    domain: 'closet',
    priority: 'P1',
    titleKo: '정가품 검사 신청 & 정품 인증서 발급 (LegitGrails 글로벌 + 국내 제휴 선택형 · 라이브 다각도 촬영)',
    titleEn: 'Authenticity Guard Request & Digital Certificate (LegitGrails Global + Domestic Partner · Live Multi-Angle Capture)',
    actor: 'member',
    entry: {
      route: '/closet',
      triggerLabelKo: '내 옷장 보유 의류 상세 시트(/item/:id)에서 [정가품 검사 신청] 버튼 탭',
      selector: '[data-open-authenticity-guard-btn="true"]',
    },
    steps: [
      'AuthenticityGuardModal([data-authenticity-guard-modal="true"]) 오픈 -> GET /api/authenticity/partners로 감정기관(LegitGrails 글로벌·국내 제휴 선택형)·Pro 월 1회 크레딧·아키비스트 Express 할인·PG 결제 설정·카테고리별 필수 4컷 목록 조회',
      '라이브 카메라 전용 안내([data-auth-live-policy-notice="true"]) 확인 후 감정기관([data-auth-partner-option="legitgrails"])·속도(Standard/Express) 선택 및 필수 4컷([data-auth-angle-grid="true"])을 LivePossessionCamera 2프레임 모션 증명으로 촬영 (갤러리 업로드 차단)',
      '화면을 열거나 다시 시도하면 GET /api/authenticity/submissions에서 이 옷의 결제 상태를 확인합니다. 결제 확인 중에는 새 결제를 막고, 이미 결제한 미접수 주문은 그대로 쓰거나 환불을 요청할 수 있습니다(POST /api/authenticity/orders/:orderId/refund).',
      '새 결제가 필요하면 서버에서 사진과 촬영 증명, 금액을 검증하고 결제 확인 중으로 기록한 뒤 결제창을 엽니다(POST /api/authenticity/checkout). 같은 옷에 결제와 Pro 크레딧을 중복 사용할 수 없습니다.',
      'POST /api/authenticity/submissions([data-auth-submit-btn="true"]) 접수 후 서명된 감정기관 웹훅(POST /api/authenticity/webhooks/:partnerId) 또는 상태 조회(POST /api/authenticity/submissions/:submissionId/sync)로 결과를 확인하고, 요청받은 사진을 추가로 제출합니다(POST /api/authenticity/submissions/:submissionId/additional-photos). 샌드박스에서는 모의 판정을 사용할 수 있습니다.',
      '추가 사진을 기다리는 시간을 제외하고 48시간이 지나면 회원이 직접 대기를 끝낼 수 있습니다(POST /api/authenticity/submissions/:submissionId/stop-waiting). 감정을 취소하면 환불 요청을 기록하거나 Pro 크레딧 1회를 돌려줍니다.',
      '관리자만 환불 대기 주문, 48시간 이상 답이 없는 감정, 취소 후 도착한 판정을 오래된 순으로 확인합니다(GET /api/admin/authenticity/review).',
      '상세 시트([data-open-auth-certificate-btn="true"])에서 AuthenticityCertificateSheet([data-authenticity-certificate-sheet="true"]) 오픈 -> GET /api/authenticity/submissions · GET /api/authenticity/submissions/:submissionId로 SHA-256 디지털 인증서 확인, 희귀도(유니크/마스터피스) 승격, +120~350 XP 지급 및 아키비스트 T4 각인(PATCH /api/authenticity/garments/:garmentId/inscription)',
    ],
    exit: {
      outcomeKo: '정가품 검사 신청 모달([data-authenticity-guard-modal="true"])에서 라이브 4컷 촬영·결제·접수가 완료되고, 정품 인증서 시트([data-authenticity-certificate-sheet="true"])에서 디지털 인증서·추가 촬영·희귀도 승격·각인까지 확인됨',
      selector: '[data-authenticity-guard-modal="true"]',
      apiEndpoints: [
        'GET /api/authenticity/partners',
        'POST /api/authenticity/checkout',
        'POST /api/authenticity/orders/:orderId/refund',
        'GET /api/authenticity/submissions',
        'GET /api/authenticity/submissions/:submissionId',
        'POST /api/authenticity/submissions',
        'POST /api/authenticity/submissions/:submissionId/sync',
        'POST /api/authenticity/submissions/:submissionId/stop-waiting',
        'POST /api/authenticity/submissions/:submissionId/additional-photos',
        'POST /api/authenticity/submissions/:submissionId/simulate-verdict',
        'PATCH /api/authenticity/garments/:garmentId/inscription',
        'POST /api/authenticity/webhooks/:partnerId',
        'GET /api/admin/authenticity/review',
      ],
    },
    sourceFiles: [
      'src/components/ItemDetailSheet.jsx',
      'src/components/authenticity/AuthenticityGuardModal.tsx',
      'src/components/authenticity/AuthenticityCertificateSheet.tsx',
      'src/components/AdminManagementView.jsx',
      'src/components/camera/LivePossessionCamera.tsx',
      'src/services/authenticityGuardService.ts',
      'server/phase3Router.js',
      'server/routes/adminCoreRoutes.js',
      'server/billingService.js',
      'server/authenticity/paymentOrderRetention.js',
      'server/authenticity/authenticityService.js',
      'server/authenticity/partnerRegistry.js',
      'server/authenticity/adapters/legitgrailsAdapter.js',
      'server/authenticity/adapters/krPartnerAdapter.js',
    ],
    coverage: {
      e2e: ['tests/e2e/user-process-map-journeys.spec.ts'],
      api: ['tests/api/phase3AuthenticityGuard.test.ts'],
      unit: ['tests/unit/phase3AuthenticityGuard.test.ts'],
    },
  },
  {
    id: 'UPM-CLOSET-09',
    domain: 'closet',
    priority: 'P1',
    titleKo: '이 옷의 시작과 끝 (구매 · 착용 · 세탁 · 수선 · 넘겨주기 기록)',
    titleEn: 'Garment Life History (Purchase, Wear, Wash, Repair & Hand-over)',
    actor: 'member',
    entry: {
      route: '/item/:id',
      triggerLabelKo: '보유 의류 상세 시트 상단 [이 옷의 시작과 끝] 행 탭',
      selector: '[data-open-garment-life-btn="true"]',
    },
    steps: [
      'GET /api/garments/:id/life로 세탁·수선 기록, 캘린더 착용 일수, 세탁 바구니 완료일 조회',
      '세탁 기록하기·수선 기록하기 인라인 폼 저장(POST /api/garments/:id/life) 및 인라인 확인 삭제(DELETE /api/garments/:id/life/:eventId)',
      '개인정보 제외 텍스트 내보내기 미리보기(공유/복사) 또는 넘겨주기 준비(ResaleListingKitModal) 열기',
    ],
    exit: {
      outcomeKo: '옷별 기록 타임라인 조회·추가·삭제 및 개인정보 없는 내보내기 미리보기가 동작함',
      selector: '[data-garment-life-sheet="true"]',
      apiEndpoints: [
        'GET /api/garments/:id/life',
        'POST /api/garments/:id/life',
        'DELETE /api/garments/:id/life/:eventId',
      ],
    },
    sourceFiles: [
      'src/services/garmentLife.ts',
      'src/components/life/GarmentLifeSheet.tsx',
      'src/components/life/GarmentLifeSheet.css',
      'src/components/ItemDetailSheet.jsx',
      'src/components/SmartLaundryBasketModal.jsx',
      'server/routes/garmentLifeRoutes.js',
      'server/garmentLifeEventService.js',
      'server/garmentChangeHistoryService.js',
    ],
    coverage: {
      e2e: ['tests/e2e/garment-life.spec.ts'],
      api: ['tests/api/garmentChangeHistory.test.ts'],
      unit: ['tests/unit/garmentLife.test.ts'],
    },
  },
  {
    id: 'UPM-CLOSET-10',
    domain: 'closet',
    priority: 'P1',
    titleKo: '착장 사진이나 주문 화면에서 등록할 옷 찾기 (서버 전용)',
    titleEn: 'Preview Garments from an Outfit Photo or Order Screenshot (API Only)',
    actor: 'member',
    entry: {
      route: '/api/auth/quota',
      triggerLabelKo: '로그인한 회원이 multiAdd로 여러 벌 등록 기능을 사용할 수 있는지 확인',
    },
    steps: [
      '기본값은 꺼짐이며 두 분석 요청은 404를 반환함. 기능을 켜면 분석 권한과 AI 처리 동의를 확인',
      '착장 사진은 가장 크게 나온 사람의 옷을 최대 8벌까지 찾고, 위치를 지정해 다시 요청하면 그 지점의 옷 한 벌만 분석',
      '주문 화면은 개인정보를 걸러내고 반품·취소·의류 외 상품을 별도로 분류',
      '사진 한 장당 등록 분석 한도를 먼저 쓰고 소진 후에는 일반 한도를 사용. 등록할 옷이 없으면 차감하지 않음',
    ],
    exit: {
      outcomeKo: '사진과 분석 결과를 저장하지 않고 후보와 중복 여부를 반환함. 따로 등록한 주문 화면 정보는 영수증 인증으로 인정하지 않음',
      apiEndpoints: [
        'GET /api/auth/quota',
        'POST /api/garments/outfit-ingest',
        'POST /api/garments/order-ingest',
        'POST /api/garments',
      ],
    },
    sourceFiles: [
      'server/api.js',
      'server/billingAndAccountRouter.js',
      'server/routes/garmentIngestRoutes.js',
      'server/routes/visionAnalysisHandler.js',
      'server/multiAdd.js',
      'server/multiGarmentVision.js',
      'server/garmentCutouts.js',
      'server/orderPrivacy.js',
      'server/routes/garmentCrudRoutes.js',
      'src/shared/resaleListingProof.js',
    ],
    coverage: {
      e2e: [],
      api: ['tests/api/multiGarmentIngest.test.ts', 'tests/api/orderScreenshotProof.test.ts'],
      unit: ['tests/unit/multiGarmentVision.test.ts', 'tests/unit/garmentCutouts.test.ts'],
    },
  },

  // ==================== C. AI 피팅 스튜디오 (6) ====================
  {
    id: 'UPM-STUDIO-01',
    domain: 'studio',
    priority: 'P0',
    titleKo: '평면 룩북(Flat-Lay) 다중 레이어 조합 · 코디 저장',
    titleEn: 'Editorial Flat-Lay Multi-Layer Styling & Save',
    actor: 'member',
    entry: {
      route: '/',
      triggerLabelKo: '피팅 스튜디오 하단 서랍에서 상의·하의·아우터·신발·액세서리 장착',
    },
    steps: [
      '0ms 1:1 슬롯 동기화 평면 룩북 조합 및 액세서리/주얼리 좌우 서브파트 장착',
      '코디 저장(POST /api/outfits) 및 저장된 히스토리 조회',
    ],
    exit: {
      outcomeKo: '착장 조합 저장 완료 및 캘린더·히스토리에서 즉시 재사용 가능',
      apiEndpoints: ['POST /api/outfits', 'GET /api/outfits'],
      telemetryEvent: 'outfit_saved',
    },
    sourceFiles: ['src/components/OutfitStudioView.jsx', 'src/components/EditorialFlatLayBoard.jsx'],
    coverage: {
      e2e: ['tests/e2e/inclusive-isometric-vton.spec.ts', 'tests/e2e/vton-2d-viewer.spec.ts'],
      api: ['tests/api/garmentMetadataCrud.test.ts'],
      unit: ['tests/unit/vtonUiRefinements.test.ts'],
    },
  },
  {
    id: 'UPM-STUDIO-02',
    domain: 'studio',
    priority: 'P0',
    titleKo: '360도 AI VTON 비동기 합성 · 중복 락 · 실패 자동 환불',
    titleEn: '360° Async AI VTON Synthesis, Lock & Auto-Refund',
    actor: 'member',
    entry: {
      route: '/',
      triggerLabelKo: '피팅 스튜디오에서 AI 가상 피팅 실행 및 8각도 회전 탐색',
    },
    steps: [
      'POST /api/vton/jobs 비동기 큐 등록 (중복 착장 409 분산 락 보호)',
      'GET /api/vton/jobs/:id 폴링 또는 GET /api/vton/jobs/:id/stream SSE 수신 및 이탈 복구(resumeActiveVtonJobIfAny)',
      '합성 실패 시 크레딧 자동 환불 + 평면 룩북 폴백 및 1클릭 재시도',
    ],
    exit: {
      outcomeKo: '8각도 포토리얼 피팅 결과 렌더링, 2-Tier 고속 프리뷰·계측 또는 실패 시 크레딧 손실 0원 복구',
      apiEndpoints: [
        'POST /api/vton/jobs',
        'GET /api/vton/jobs/:id',
        'GET /api/vton/jobs/:id/stream',
        'POST /api/vton/preview',
        'GET /api/vton/metrics',
      ],
      telemetryEvent: 'vton_completed',
    },
    sourceFiles: [
      'src/services/vton2DService.ts',
      'src/services/vton2d/previewSynthesis.ts',
      'src/three/meanflowMotionEngine.ts',
      'src/components/Studio2DFittingViewer.jsx',
      'server/vtonRouter.js',
      'server/vtonPreviewRoutes.js',
      'server/vtonTelemetryService.js',
      'server/meanflowPreviewAdapter.js',
      'server/meanflowTurnaroundAdapter.js',
    ],
    coverage: {
      e2e: ['tests/e2e/inclusive-isometric-vton.spec.ts', 'tests/e2e/vton-2d-viewer.spec.ts'],
      api: [
        'tests/api/wave3VtonJobsAndBilling.test.ts',
        'tests/api/wave5LiveWiringAndLocks.test.ts',
        'tests/api/vtonQcMiddleware.test.ts',
        'tests/api/meanflowPreviewAndMetrics.test.ts',
      ],
      unit: [
        'tests/unit/wave5AsyncVtonAndWellKnown.test.ts',
        'tests/unit/vtonQualityControl.test.ts',
        'tests/unit/meanflowPhases.test.ts',
      ],
    },
  },
  {
    id: 'UPM-STUDIO-03',
    domain: 'studio',
    priority: 'P1',
    titleKo: '실시간 날씨 다이내믹 아일랜드 · 스트리트뷰 무대 연출 및 Look 1/2 3종 AI 코디 추천',
    titleEn: 'Live Weather Dynamic Island, Street View Staging & Look 1/2 3-Variant AI Picks',
    actor: 'member',
    entry: {
      route: '/',
      triggerLabelKo:
        '스튜디오 상단 날씨 캡슐 400ms 길게 누르기·빠른 탭(첫 방문 힌트 포함), 장소 검색, AI 코디 추천 버튼 또는 오후 8시 내일 코디 팝업 선택',
      selector: '[data-atelier-weather-capsule="true"]',
    },
    steps: [
      '상단 3존 HUD 중앙 날씨 캡슐([data-atelier-weather-capsule="true"]) 첫 방문 힌트([data-weather-discover-hint="true"]) 확인 후 400ms 길게 누르기(14px 초과 드래그 시 취소) 또는 빠른 탭·키보드 Enter로 WeatherDynamicIslandModal([data-weather-island-expanded="true"], [data-weather-open-trigger])을 제자리 확장',
      '확장된 날씨 아일랜드에서 오늘/내일 전환·도시/시나리오 변경·현재 위치 또는 검색 목적지 날씨(GET /api/weather/recommendations)·스트리트뷰 배경 로드 후 접기 버튼([data-weather-island-close="true"])·Esc·배경 탭으로 복귀',
      '1일 1회 DB 캐시 하이브리드 AI 디렉터로 Look 1·Look 2 각 3가지 코디(1/2/3) 구성 및 우천 시 자동 우산 제안·무대 날씨 레이어([data-effective-weather]) 반영',
      '상단 우측 Look 1/2 및 1·2·3 버튼 클릭 시 무료 1번/프리미엄 2·3번 착장과 전체·아이템별 코디 해설 팝업([data-outfit-explanation-popup="true"] · A2UI 1.0 원탭 슬롯 교체 및 실시간 재평가·원복 포함) 제공',
    ],
    exit: {
      outcomeKo:
        '제자리 확장 날씨 아일랜드([data-weather-island-expanded="true"])와 날씨 레이어([data-effective-weather]), Look 1/2 (1·2·3번) AI 착장 및 전체·아이템별 선정 이유 팝업이 즉시 반영됨',
      selector: '[data-weather-island-expanded="true"]',
      apiEndpoints: ['GET /api/weather/recommendations', 'POST /api/auth/cbt-upgrade-premium'],
    },
    sourceFiles: [
      'src/components/weather/WeatherDynamicIslandModal.tsx',
      'src/components/weather/weatherIslandLayout.ts',
      'src/components/weather/WeatherDynamicIsland.css',
      'src/components/StageStreetViewMapSheet.tsx',
      'src/components/WeatherCanvasOverlay.tsx',
      'src/components/OutfitStudioView.jsx',
      'src/components/studio/useStudioPlaceBackdrop.ts',
      'src/components/Studio25DCanvas.jsx',
      'src/components/Studio2DFittingViewer.jsx',
      'src/components/studio/OutfitExplanationPopup.tsx',
      'src/services/a2uiDecisionSurfaces.ts',
      'src/styles/a2uiEditorialDecision.css',
      'src/a2ui/A2uiSurfaceRenderer.tsx',
      'src/a2ui/AtelierCatalog.tsx',
      'src/a2ui/AtelierOpsCards.tsx',
      'src/a2ui/a2uiCatalogSpec.ts',
      'src/a2ui/a2uiValidator.ts',
      'src/shared/outfitStylingEngine.js',
      'src/shared/outfitStylingScoring.js',
      'src/shared/outfitStylingPresets.js',
      'src/shared/outfitExplanationBuilder.js',
      'src/shared/premiumFeatures.js',
      'server/engine.js',
      'server/dailyOutfitDirectorService.js',
      'server/mapsBackdropService.js',
      'server/routes/wardrobeInsightsRoutes.js',
      'server/routes/authSessionAndUserStateRoutes.js',
    ],
    coverage: {
      e2e: [
        'tests/e2e/mobile-flows.spec.ts',
        'tests/e2e/inclusive-isometric-vton.spec.ts',
        'tests/e2e/vton-2d-viewer.spec.ts',
        'tests/e2e/a2ui-wave3-decision-sheets.spec.ts',
        'tests/e2e/outfits-basket-and-new-day.spec.ts',
      ],
      api: [
        'tests/api/garmentMetadataCrud.test.ts',
        'tests/api/weatherLookVariantsPaywall.test.ts',
        'tests/api/wardrobeInsights.test.ts',
      ],
      unit: [
        'tests/unit/weatherDynamicIsland.test.ts',
        'tests/unit/liveWeatherResolution.test.ts',
        'tests/unit/mapsPlaceBackdrop.test.ts',
        'tests/unit/outfitStylingEngine.test.ts',
        'tests/unit/outfitExplanationBuilder.test.ts',
        'tests/unit/dailyOutfitDirectorService.test.ts',
        'tests/unit/a2uiWave3DecisionSurfaces.test.ts',
      ],
    },
  },
  {
    id: 'UPM-STUDIO-04',
    domain: 'studio',
    priority: 'P2',
    titleKo: '배경 스토어 · 풀스크린 3D 4막 시네마틱 뽑기 · 10스택 확정 프리즘 합성 및 클라우드 동기화',
    titleEn: 'Stage Backdrop Store, Fullscreen 3D 4-Act Gacha, 10-Stack Prism Synthesis & Cloud Sync',
    actor: 'member',
    entry: {
      route: '/',
      triggerLabelKo: '스튜디오 배경 스토어 버튼 선택',
      selector: '[data-open-store-btn="true"]',
    },
    steps: [
      '진입 시 GET /api/user/economy 서버 권위 경제 상태 로드(미동기화 계정은 PUT /api/user/economy 1회 무손실 이관) 및 StoreModal 오픈 -> 일일 무료 뽑기(0 i), 1회 뽑기(10 i), 10연속 뽑기(90 i · 10% 할인), 또는 확정 프리즘(B/A/S) 사용 실행',
      'GachaFullScreenPortal 풀스크린 3D 4막 시네마틱(상단 잔여 재화 i·프리즘 HUD + 효과음 음소거 토글, 메탈릭 아틀리에 팩 스와이프/탭 개봉 -> HDR 블룸·GLSL 광선 폭발/등급 반전 -> 18종 공간 바이옴 난입 -> 3D 홀로그램 카드 플립 / 10연속 순차 플립 그리드) 재생 및 건너뛰기(Skip)',
      '동일 배경 10스택 도달 시 스택 -10 차감 및 상위 기본 등급 확정 프리즘 +1 자동 변환(영구 착용권 보존)',
      'Act 4 결과 독에서 바로 착용하기 / 보관함에 넣기 / 1회 더 뽑기(10 i) / 10연속 뽑기(90 i) 연속 실행 및 POST /api/user/economy/tx 서버 권위 거래 원장·낙관적 CAS(baseVersion · txId 멱등성 · 409 충돌 시 서버 상태 재조정) 동기화',
    ],
    exit: {
      outcomeKo: '획득한 배경 인벤토리 스택·확정 프리즘·잔여 재화(i)·선택 착용 상태가 서버 거래 원장(version CAS)과 일치하게 반영 완료',
      selector: '[data-store-draw-result="true"]',
      apiEndpoints: ['GET /api/user/economy', 'PUT /api/user/economy', 'POST /api/user/economy/tx'],
    },
    sourceFiles: [
      'src/components/OutfitStudioView.jsx',
      'src/components/studio/useStudioStageEconomy.ts',
      'src/components/StoreModal.jsx',
      'src/components/BackgroundPickerModal.jsx',
      'src/components/gacha/GachaFullScreenPortal.tsx',
      'src/components/gacha/GachaPortalRevealHud.tsx',
      'src/components/gacha/GachaMultiRevealGrid.tsx',
      'src/components/gacha/GachaFullScreenPortal.css',
      'src/components/gacha/GachaHoloCard.css',
      'src/components/three/StoreThreeGachaStage.tsx',
      'src/components/three/threeRuntimeCapabilities.ts',
      'src/three/gacha/gachaTierPalette.ts',
      'src/three/gacha/gachaBiomeStages.ts',
      'src/three/gacha/gachaFixtureIgnition.ts',
      'src/three/gacha/gachaPackRig.ts',
      'src/three/gacha/gachaVfxShaders.ts',
      'src/three/gacha/gachaSoundEngine.ts',
      'src/three/gacha/gachaCinematicDirector.ts',
      'src/utils/stageBackgroundCatalog.ts',
      'src/utils/stageParallaxCatalog.ts',
      'src/hooks/useStageParallaxRig.ts',
      'src/components/FittingAtelierBackdrop.tsx',
      'src/components/StageParallaxForegroundPlane.tsx',
      'src/services/economyCloudSync.ts',
      'src/shared/economyAttendance.js',
      'server/economyLedgerService.js',
      'server/economyLedgerValidation.js',
      'server/userStateService.js',
      'server/routes/authSessionAndUserStateRoutes.js',
      'server/api.js',
    ],
    coverage: {
      e2e: ['tests/e2e/mobile-flows.spec.ts'],
      api: [
        'tests/api/wave2GrowthAndSync.test.ts',
        'tests/api/waveCEconomyLedgerAndAttendance.test.ts',
      ],
      unit: [
        'tests/unit/storeAndAttendance.test.ts',
        'tests/unit/gachaV2CinematicAndSync.test.ts',
        'tests/unit/stageParallaxRig.test.ts',
        'tests/unit/waveCEconomyLedgerAndAttendance.test.ts',
      ],
    },
  },
  {
    id: 'UPM-STUDIO-05',
    domain: 'studio',
    priority: 'P2',
    titleKo: '10사과(APPLE 10) 3D/2D 미니게임 플레이 (/minigame)',
    titleEn: 'APPLE 10 3D/2D Minigame',
    actor: 'guest',
    entry: {
      route: '/minigame',
      triggerLabelKo: '/minigame 경로 진입 후 게임 시작 버튼 클릭',
    },
    steps: [
      'Three.js 3D WebGL / 2D 보드 렌더링 및 드래그 합산 선택',
      '힌트·테마 전환·리셋 조작',
    ],
    exit: {
      outcomeKo: '오류 없이 보드 인터랙션 및 점수 갱신 완료',
    },
    sourceFiles: ['src/minigame/FruitBoxGamePage.tsx', 'src/minigame/fruitBoxEngine.ts'],
    coverage: {
      e2e: ['tests/e2e/minigame-apple-3d.spec.ts'],
      api: [],
      unit: ['tests/unit/fruitBoxEngine.test.ts', 'tests/unit/fruitBoxStorage.test.ts'],
    },
  },
  {
    id: 'UPM-STUDIO-06',
    domain: 'studio',
    priority: 'P1',
    titleKo: '오늘 아침 코디 확인과 한 번에 착용 기록',
    titleEn: 'Today Morning Look Sheet & One-Tap Wear Log',
    actor: 'member',
    entry: {
      route: '/',
      triggerLabelKo: '오전 5시부터 10시 59분 자동 오픈 또는 날씨 아일랜드 내 [오늘 아침 코디 보기] 버튼 선택',
      selector: '[data-open-morning-look-btn="true"]',
    },
    steps: [
      '스튜디오 추천 코디 최대 3장을 중복 없이 스냅 카드로 스냅샷 표시하고 실시간 날씨(미확인 시 숫자 없이 안내) 표시',
      '오늘 이미 착용 기록이 있는지 GET /api/calendar 또는 브라우저 저장소 확인 후 이미 있으면 완료 상태로 오픈',
      '오늘 입었어요 탭 시 status=worn 기록(POST /api/calendar 또는 saveDemoCalendarLog) 및 방금 저장한 경우에만 되돌리기(DELETE) 제공',
    ],
    exit: {
      outcomeKo: '오늘 착용 기록 완료 상태 또는 스튜디오 적용, 캘린더 이동 완료',
      selector: '[data-morning-look-recorded="true"]',
      apiEndpoints: ['GET /api/calendar', 'POST /api/calendar', 'DELETE /api/calendar/:id'],
    },
    sourceFiles: [
      'src/components/morning/MorningLookSheet.tsx',
      'src/components/morning/MorningLookSheet.css',
      'src/services/morningLook.ts',
      'src/components/OutfitStudioView.jsx',
      'src/components/studio/StudioWeatherIslandContent.tsx',
    ],
    coverage: {
      e2e: ['tests/e2e/morning-look.spec.ts'],
      api: [],
      unit: ['tests/unit/morningLook.test.ts'],
    },
  },

  // ==================== D. 캘린더 · 여행 패킹 (3) ====================
  {
    id: 'UPM-CAL-01',
    domain: 'calendar',
    priority: 'P0',
    titleKo: 'OOTD 일자별 착용 기록 추가 · 원자적 수정 · 삭제',
    titleEn: 'Daily OOTD Wear Log CRUD & Wear-Count Sync',
    actor: 'member',
    entry: {
      route: '/calendar',
      triggerLabelKo: '캘린더 날짜 셀 선택 후 슬라이드 드로어에서 착용 의류 저장',
      selector: '[data-calendar-date]',
    },
    steps: [
      '착용 의류/코디 선택 -> POST /api/calendar 저장',
      '기록 수정(PATCH /api/calendar/:id) 시 변경 전/후 wear_count 원자적 보정',
      '기록 삭제(DELETE /api/calendar/:id)',
    ],
    exit: {
      outcomeKo: '캘린더 날짜 셀(.has-entry) 반영, 수정·삭제 및 누적 착용 횟수 정확 동기화',
      selector: '[data-calendar-date].has-entry',
      apiEndpoints: ['GET /api/calendar', 'POST /api/calendar', 'PATCH /api/calendar/:id', 'DELETE /api/calendar/:id'],
      telemetryEvent: 'wear_logged',
    },
    sourceFiles: ['src/components/CalendarView.jsx', 'src/components/calendar/CalendarSlideOverDrawer.jsx', 'server/api.js'],
    coverage: {
      e2e: ['tests/e2e/user-process-map-journeys.spec.ts'],
      api: ['tests/api/wave1RetentionCore.test.ts'],
      unit: ['tests/unit/wave1CoreFixes.test.ts'],
    },
  },
  {
    id: 'UPM-CAL-02',
    domain: 'calendar',
    priority: 'P2',
    titleKo: '캘린더 일일 출석 체크(+10 i) 및 .ics 외부 캘린더 내보내기',
    titleEn: 'Daily Attendance Reward & .ics Calendar Export',
    actor: 'member',
    entry: {
      route: '/calendar',
      triggerLabelKo: '캘린더 상단 출석 체크 카드 버튼 또는 .ics 내보내기 버튼 탭',
      selector: '[data-calendar-attendance-btn="true"]',
    },
    steps: [
      '진입 시 GET /api/user/economy 서버 권위 상태 로드(미동기화 계정은 PUT /api/user/economy 1회 무손실 이관) 후 attendanceDates 단일 원본에서 연속 출석 일수 산출',
      '출석 버튼 탭 -> POST /api/user/economy/tx(txType: attendance_claim · txId 멱등성 · 일별 부분 유니크 제약 · 낙관적 CAS)로 일일 +10 i 및 7일(+50 i)·30일(+200 i) 연속 보너스 중복 없이 지급',
      '외부 캘린더(.ics) 파일 다운로드',
    ],
    exit: {
      outcomeKo: '출석 잔액·연속 일수 UI 갱신 및 서버 권위 거래 원장(version CAS) 동기화 완료',
      selector: '[data-calendar-attendance-card="true"]',
      apiEndpoints: ['GET /api/user/economy', 'PUT /api/user/economy', 'POST /api/user/economy/tx'],
    },
    sourceFiles: [
      'src/components/CalendarView.jsx',
      'src/utils/stageBackgroundCatalog.ts',
      'src/services/economyCloudSync.ts',
      'src/shared/economyAttendance.js',
      'server/economyLedgerService.js',
      'server/economyLedgerValidation.js',
      'server/userStateService.js',
      'server/routes/authSessionAndUserStateRoutes.js',
      'server/garmentMediaHelpers.js',
    ],
    coverage: {
      e2e: ['tests/e2e/mobile-flows.spec.ts'],
      api: [
        'tests/api/wave2GrowthAndSync.test.ts',
        'tests/api/waveCEconomyLedgerAndAttendance.test.ts',
      ],
      unit: [
        'tests/unit/storeAndAttendance.test.ts',
        'tests/unit/waveCEconomyLedgerAndAttendance.test.ts',
      ],
    },
  },
  {
    id: 'UPM-CAL-03',
    domain: 'calendar',
    priority: 'P1',
    titleKo: 'AI 여행 패킹 리스트 생성 · 체크 · 관리',
    titleEn: 'AI Travel Packing List Generation & Checklist',
    actor: 'member',
    entry: {
      route: '/calendar',
      triggerLabelKo: '캘린더 상단 [여행 패킹] 버튼 탭',
      selector: '[data-calendar-packing-btn="true"]',
    },
    steps: [
      'TravelPackingSheet 오픈 -> 목적지·일정·기후 입력 후 패킹 리스트 생성(POST /api/packing-lists) 및 재활용 캡슐 레일([data-packing-capsule-rail="true"])·A2UI 1.0 패킹 브리프([data-packing-brief-accordion="true"]) 확인',
      '세탁 바구니 미세탁 의류 경고([data-packing-laundry-warning="true"]) 원탭 깨끗한 옷 교체 및 일자별 추천 의류 체크박스 토글(PATCH /api/packing-lists/:id)',
    ],
    exit: {
      outcomeKo: '생성된 여행 패킹 요약 카드·캡슐 레일·미세탁 교체 및 일자별 체크리스트 영속 저장',
      selector: '[data-packing-summary="true"]',
      apiEndpoints: ['GET /api/packing-lists', 'POST /api/packing-lists', 'PATCH /api/packing-lists/:id'],
      telemetryEvent: 'packing_list_created',
    },
    sourceFiles: [
      'src/components/TravelPackingSheet.tsx',
      'src/components/CalendarView.jsx',
      'src/services/a2uiDecisionSurfaces.ts',
      'src/styles/a2uiEditorialDecision.css',
      'src/a2ui/A2uiSurfaceRenderer.tsx',
      'src/a2ui/AtelierCatalog.tsx',
      'src/a2ui/AtelierOpsCards.tsx',
      'src/a2ui/a2uiCatalogSpec.ts',
      'src/a2ui/a2uiValidator.ts',
      'server/a2uiDecisionBuilder.js',
      'server/routes/packingListRoutes.js',
      'server/api.js',
    ],
    coverage: {
      e2e: ['tests/e2e/user-process-map-journeys.spec.ts', 'tests/e2e/a2ui-wave3-decision-sheets.spec.ts'],
      api: ['tests/api/wave2GrowthAndSync.test.ts', 'tests/api/a2uiWave3DecisionApi.test.ts'],
      unit: ['tests/unit/wave2ResaleOotdPacking.test.ts', 'tests/unit/a2uiWave3DecisionSurfaces.test.ts'],
    },
  },

  // ==================== E. 리포트 · 리셀 · 제휴 (4) ====================
  {
    id: 'UPM-STATS-01',
    domain: 'stats',
    priority: 'P0',
    titleKo: '내 옷장 리포트(중복방지 절약액 · 활용률 · 결품 위시 담기)',
    titleEn: 'Wardrobe Report: Mindful Savings, Utilization & Gap Picks',
    actor: 'member',
    entry: {
      route: '/stats',
      triggerLabelKo: '하단 [리포트] 탭 진입 후 결품 추천 카드에서 [위시에 후보 담기] 선택',
      selector: '[data-stats-mindful-bento="true"]',
    },
    steps: [
      'GET /api/analytics 절약액·활용률 링·카테고리/색상 차트 렌더링',
      '결품 추천 카드에서 [위시에 후보 담기]([data-gap-save-btn]) 원탭 저장 -> POST /api/garments',
    ],
    exit: {
      outcomeKo: '절약액·활용률 정상 표시 및 결품 추천 아이템 위시리스트 영속 저장(.is-saved)',
      selector: '[data-gap-save-btn].is-saved',
      apiEndpoints: ['GET /api/analytics', 'POST /api/garments'],
      telemetryEvent: 'gap_rec_clicked',
    },
    sourceFiles: [
      'src/components/StatsView.jsx',
      'src/services/wardrobeGapEngine.ts',
      'server/routes/wardrobeInsightsRoutes.js',
    ],
    coverage: {
      e2e: ['tests/e2e/wave-commercial-flows.spec.ts', 'tests/e2e/a2ui-wave3-decision-sheets.spec.ts'],
      api: ['tests/api/wave1RetentionCore.test.ts', 'tests/api/wardrobeInsights.test.ts'],
      unit: ['tests/unit/wave3GapEngineAndProUi.test.ts', 'tests/unit/a2uiWave3DecisionSurfaces.test.ts'],
    },
  },
  {
    id: 'UPM-STATS-02',
    domain: 'stats',
    priority: 'P0',
    titleKo: '옷장 빈틈 제휴 탐색 시트 · 위시 저장 후 스튜디오 이동',
    titleEn: 'Wardrobe Gap Affiliate Explorer & Try-On Handoff',
    actor: 'member',
    entry: {
      route: '/stats',
      triggerLabelKo: '결품 추천 카드 [제휴 탐색] 버튼 탭',
      selector: '[data-gap-open-sheet-btn]',
    },
    steps: [
      'GapAffiliateSheet 오픈 -> 보유 옷장 매칭 썸네일·40회 착용 기준 CPW 및 A2UI 1.0 예산·톤 ChoicePicker 필터([data-gap-filter-accordion="true"]) 확인',
      '무신사·29CM·SSG·브랜드 검색 4개 HTTPS 제휴 링크([data-gap-affiliate-links="true"]) 클릭(affiliate_gap_clicked) 또는 [위시리스트 저장 · 바로 입어보기]',
    ],
    exit: {
      outcomeKo: 'A2UI 1.0 예산·톤 필터, 4개 HTTPS 제휴 링크 노출 및 위시 저장 후 피팅 스튜디오 전환',
      selector: '[data-gap-affiliate-sheet="true"]',
      apiEndpoints: ['POST /api/garments', 'POST /api/telemetry/events'],
      telemetryEvent: 'affiliate_gap_clicked',
    },
    sourceFiles: [
      'src/components/GapAffiliateSheet.tsx',
      'src/components/StatsView.jsx',
      'src/services/wardrobeGapEngine.ts',
      'src/services/a2uiDecisionSurfaces.ts',
      'src/styles/a2uiEditorialDecision.css',
      'src/a2ui/A2uiSurfaceRenderer.tsx',
      'src/a2ui/AtelierCatalog.tsx',
      'src/a2ui/AtelierOpsCards.tsx',
      'src/a2ui/a2uiCatalogSpec.ts',
      'src/a2ui/a2uiValidator.ts',
      'server/routes/authSessionAndUserStateRoutes.js',
    ],
    coverage: {
      e2e: ['tests/e2e/wave-commercial-flows.spec.ts', 'tests/e2e/a2ui-wave3-decision-sheets.spec.ts'],
      api: ['tests/api/wave6AccountExport.test.ts'],
      unit: [
        'tests/unit/wave6CareAffiliateAndBackup.test.ts',
        'tests/unit/a2uiWave3DecisionSurfaces.test.ts',
      ],
    },
  },
  {
    id: 'UPM-STATS-03',
    domain: 'stats',
    priority: 'P1',
    titleKo: '잠자는 옷 리셀 판매 키트(당근·번개·KREAM) & OOTD 공유 카드',
    titleEn: 'Sleeper Resale Listing Kit & OOTD Share Card',
    actor: 'member',
    entry: {
      route: '/stats',
      triggerLabelKo: '잠자는 옷 카드에서 [리셀 키트] 버튼 탭',
      selector: '[data-sleeper-resale-btn]',
    },
    steps: [
      'ResaleListingKitModal 오픈 -> 당근/번개장터/KREAM 맞춤 판매 문구 전환·복사',
      'OOTD 공유 카드 탭 전환 -> 9:16 / 4:5 비율 선택 및 PNG 저장',
    ],
    exit: {
      outcomeKo: '리셀 판매 스펙 카드·플랫폼 문구 및 OOTD 카드 프리뷰 정상 동작',
      selector: '[data-resale-ootd-modal="true"]',
      telemetryEvent: 'resale_kit_exported',
    },
    sourceFiles: [
      'src/components/ResaleListingKitModal.tsx',
      'src/components/stats/StatsEditorialRankings.jsx',
      'src/utils/resaleListingKit.ts',
    ],
    coverage: {
      e2e: ['tests/e2e/user-process-map-journeys.spec.ts'],
      api: ['tests/api/wave2GrowthAndSync.test.ts'],
      unit: ['tests/unit/wave2ResaleOotdPacking.test.ts'],
    },
  },
  {
    id: 'UPM-STATS-04',
    domain: 'stats',
    priority: 'P0',
    titleKo: '온디바이스 얼굴 피부톤 분석(0B 업로드) · 체형 프로필 저장',
    titleEn: 'On-Device MediaPipe Skin-Tone & Body Profile Save',
    actor: 'member',
    entry: {
      route: '/stats',
      triggerLabelKo: '우측 상단 프로필 버튼 또는 [사진 · 피부톤 / 체형 설정] 탭',
    },
    steps: [
      'SkinToneAnalysisModal 오픈 -> 로컬 WASM FaceLandmarker 안면 피부톤 추론 (서버 원본 전송 0B)',
      '신장·체중·가슴·허리·어깨 체형 치수 검증 및 저장(POST /api/auth/profile, PUT /api/profile/config)',
    ],
    exit: {
      outcomeKo: '퍼스널 컬러·체형 스펙 저장 및 아바타·피팅 스튜디오 동기화',
      apiEndpoints: ['POST /api/auth/profile', 'PUT /api/profile/config'],
    },
    sourceFiles: [
      'src/components/SkinToneAnalysisModal.jsx',
      'src/services/skinToneAnalyzer.ts',
      'server/routes/authAccountProfileRoutes.js',
    ],
    coverage: {
      e2e: ['tests/e2e/mobile-flows.spec.ts', 'tests/e2e/inclusive-isometric-vton.spec.ts'],
      api: [
        'tests/api/profileHandednessVton.test.ts',
        'tests/api/wave2AuthOAuthAndProfileHardening.test.ts',
      ],
      unit: ['tests/unit/monkSkinTone.test.ts', 'tests/unit/bodyAnthropometrics.test.ts'],
    },
  },

  // ==================== F. 의류 케어 · 데이터 백업 (2) ====================
  {
    id: 'UPM-CARE-01',
    domain: 'care',
    priority: 'P1',
    titleKo: '스마트 세탁 바구니 코스 분류 · 주변 세탁소 지도 · 소재 가이드 연동',
    titleEn: 'Smart Laundry Basket Auto-Sort & Care Map',
    actor: 'member',
    entry: {
      route: '/closet',
      triggerLabelKo: '옷장 상단 세탁 바구니 아이콘 버튼 탭',
      selector: '[data-laundry-basket-toggle="true"]',
    },
    steps: [
      '일반 회원은 CBT 무료 프리미엄 원탭 업그레이드 안내 통과 후 SmartLaundryBasketModal 오픈',
      '드라이클리닝·울코스·이염 주의 자동 분류 + 소재별 케어 태그 확인',
      '주변 세탁·수선 지도 또는 소재별 케어·보관 가이드 시트 연결',
    ],
    exit: {
      outcomeKo: '세탁 바구니 서버 동기화(PUT /api/laundry-basket) 및 케어 가이드 전환',
      selector: '[data-laundry-open-care-archive="true"]',
      apiEndpoints: ['GET /api/laundry-basket', 'PUT /api/laundry-basket'],
    },
    sourceFiles: [
      'src/components/SmartLaundryBasketModal.jsx',
      'src/components/NearbyCareMapModal.jsx',
      'src/utils/garmentCareEngine.ts',
      'server/routes/authSessionAndUserStateRoutes.js',
    ],
    coverage: {
      e2e: ['tests/e2e/user-process-map-journeys.spec.ts'],
      api: ['tests/api/wave2GrowthAndSync.test.ts'],
      unit: ['tests/unit/smartLaundryAndTpoSuite.test.ts'],
    },
  },
  {
    id: 'UPM-CARE-02',
    domain: 'care',
    priority: 'P0',
    titleKo: '환절기 의류 케어 체크리스트 · 방문수거 · JSON/CSV/룩북 백업',
    titleEn: 'Seasonal Care Checklist, Pickup & Portable Backup',
    actor: 'member',
    entry: {
      route: '/stats',
      triggerLabelKo: '계정 설정 -> [의류 케어] 또는 [데이터 백업] 탭',
      selector: '[data-account-care-archive-card="true"]',
    },
    steps: [
      'WardrobeCareArchiveSheet(Stitch UI-8 B) 1탭: 환절기 체크리스트 토글, 7대 소재 가이드, 방문수거 링크',
      '2탭(데이터 백업): GET /api/account/export JSON, UTF-8 BOM CSV, 1080x1350 룩북 PNG 다운로드',
    ],
    exit: {
      outcomeKo: '체크리스트 진행률 갱신 및 민감정보 0건 포터블 백업 다운로드 준비 완료',
      selector: '[data-care-archive-sheet="true"]',
      apiEndpoints: ['GET /api/account/export'],
      telemetryEvent: 'wardrobe_data_exported',
    },
    sourceFiles: ['src/components/WardrobeCareArchiveSheet.tsx', 'src/services/garmentCareAndExport.ts', 'server/billingAndAccountRouter.js'],
    coverage: {
      e2e: ['tests/e2e/wave-commercial-flows.spec.ts'],
      api: ['tests/api/wave6AccountExport.test.ts'],
      unit: ['tests/unit/wave6CareAffiliateAndBackup.test.ts'],
    },
  },

  // ==================== G. 구독 · 계정 · 알림 · PIPA 삭제 (5) ====================
  {
    id: 'UPM-ACCT-01',
    domain: 'account',
    priority: 'P0',
    titleKo: 'iNVTRY Pro 기간 결제/해지 · 자동 갱신 없음 및 환불 안내 · 네이티브 IAP 3.1.1 가드',
    titleEn: 'iNVTRY Pro Subscription Checkout, Refund Disclosure & Native IAP Guard',
    actor: 'member',
    entry: {
      route: '/stats',
      triggerLabelKo: '계정 설정 -> [멤버십 · AI 사용량 및 Pro 업그레이드] 탭',
      selector: '[data-account-pro-billing-btn="true"]',
    },
    steps: [
      'ProSubscriptionModal(Stitch UI-5 A) 오픈 -> 실시간 VTON/Vision 잔여 할당량([data-pro-usage-meter="true"]) 조회',
      '웹: Toss v2 / PortOne v2 단건 기간 결제(월간 30일, 연간 365일, 자동 갱신 없음, 기간 종료 시 종료, 법령에 따라 raymond@ainvtry.com 환불 요청 안내) / 네이티브 앱: 외부 결제 숨김 + CBT 무료 체험 오픈',
      'POST /api/billing/checkout -> confirm -> cancel 생명주기',
    ],
    exit: {
      outcomeKo: '할당량·단건 결제(자동 갱신 없음) 및 법령 기준 메일 환불 안내 노출, 체크아웃 호출 응답 상태 메시지 표시',
      selector: '[data-pro-status-message="true"]',
      apiEndpoints: ['GET /api/billing/status', 'POST /api/billing/checkout', 'POST /api/billing/confirm', 'POST /api/billing/cancel'],
      telemetryEvent: 'pro_checkout_started',
    },
    sourceFiles: ['src/components/ProSubscriptionModal.tsx', 'server/billingService.js', 'server/billingAndAccountRouter.js'],
    coverage: {
      e2e: ['tests/e2e/wave-commercial-flows.spec.ts'],
      api: [
        'tests/api/wave3VtonJobsAndBilling.test.ts',
        'tests/api/wave3AuthBillingErasureHardening.test.ts',
      ],
      unit: [
        'tests/unit/wave3GapEngineAndProUi.test.ts',
        'tests/unit/wave5AsyncVtonAndWellKnown.test.ts',
        'tests/unit/wave7StoreReadinessAndRouter.test.ts',
        'tests/unit/wave3SecurityAndBillingHardening.test.ts',
      ],
    },
  },
  {
    id: 'UPM-ACCT-02',
    domain: 'account',
    priority: 'P1',
    titleKo: '날씨 코디 · 잠자는 옷 웹푸시 알림 설정 (발송 전에는 준비 중으로 표시)',
    titleEn: 'Weather & Unworn Push Preferences (shown as coming later until they are sent)',
    actor: 'member',
    entry: {
      route: '/stats',
      triggerLabelKo: '계정 설정 -> [알림 설정] 토글 스위치 탭',
      selector: '[data-account-notifications-card="true"]',
    },
    steps: [
      'GET /api/notifications/prefs 현재 알림 설정 로드',
      '토글 변경 -> PUT /api/notifications/prefs 저장 및 지원 브라우저 Web Push 구독 등록',
      '네이티브 앱(iOS/Android)에서는 네이티브 푸시 미연동이라 알림 카드를 숨김 (웹에서만 노출)',
    ],
    exit: {
      outcomeKo: '알림 토글 상태(aria-checked) 서버 영속 저장(dailyWeatherEnabled) 및 재조회 일치',
      selector: '[data-notif-toggle="daily_weather"][aria-checked]',
      apiEndpoints: ['GET /api/notifications/prefs', 'PUT /api/notifications/prefs', 'POST /api/notifications/push/subscribe'],
    },
    sourceFiles: ['src/components/AccountSettingsSheet.jsx', 'server/pushNotificationService.js', 'server/billingAndAccountRouter.js'],
    coverage: {
      e2e: ['tests/e2e/user-process-map-journeys.spec.ts'],
      api: ['tests/api/wave4PushScaleAndAuth.test.ts', 'tests/api/wave5LiveWiringAndLocks.test.ts'],
      unit: [
        'tests/unit/wave4NativeAndSw.test.ts',
        'tests/unit/aiConsentGateAndNativeNotifications.test.ts',
      ],
    },
  },
  {
    id: 'UPM-ACCT-03',
    domain: 'account',
    priority: 'P2',
    titleKo: '비밀번호 변경 · Google 계정 연동/해제 · 화면 테마/투명도 조정',
    titleEn: 'Password Change, OAuth Link/Unlink & Theme/Opacity Settings',
    actor: 'member',
    entry: {
      route: '/stats',
      triggerLabelKo: '계정 설정에서 테마·투명도 슬라이더 또는 비밀번호/계정 연결 조작',
    },
    steps: [
      '라이트/다크/시스템 테마 전환 및 하단 바 투명도(--hig-nav-bg-opacity) 실시간 동기화',
      '비밀번호 변경(POST /api/auth/password) 또는 Google 연결 해제(DELETE /api/auth/providers/google)',
    ],
    exit: {
      outcomeKo: '테마·투명도 전 화면 동기화 및 보안 설정 안전 업데이트',
      apiEndpoints: ['POST /api/auth/password', 'DELETE /api/auth/providers/google'],
    },
    sourceFiles: [
      'src/components/AccountSettingsSheet.jsx',
      'server/api.js',
      'server/routes/authAccountProfileRoutes.js',
      'server/routes/authSessionAndUserStateRoutes.js',
    ],
    coverage: {
      e2e: ['tests/e2e/mobile-flows.spec.ts'],
      api: ['tests/api/googleAuth.test.ts'],
      unit: ['tests/unit/p0FrontendFixes.test.ts'],
    },
  },
  {
    id: 'UPM-ACCT-04',
    domain: 'account',
    priority: 'P0',
    titleKo: '계정 및 모든 개인 데이터 즉시 영구 삭제 (PIPA / 스토어 5.1.1)',
    titleEn: 'Immediate Permanent Account & Data Erasure',
    actor: 'member',
    entry: {
      route: '/stats',
      triggerLabelKo: '계정 설정 최하단 [계정 영구 삭제] 2단계 확인 실행',
    },
    steps: [
      'confirmPermanentDelete: true 확인 후 DELETE /api/auth/account 호출',
      'DB 레코드·업로드 이미지(Zone B)·VTON 캐시(Zone C)·로컬 IndexedDB 원자적 삭제',
      '웹 삭제 안내에서 /account/delete로 이동해 로그인하면 계정 설정의 삭제 카드가 열립니다. 기존 /app/account/delete도 지원합니다.',
    ],
    exit: {
      outcomeKo: '계정 영구 삭제 완료 및 로그아웃/초기 화면 전환',
      apiEndpoints: ['DELETE /api/auth/account'],
    },
    sourceFiles: [
      'src/components/AccountSettingsSheet.jsx',
      'server/api.js',
      'server/routes/authAccountProfileRoutes.js',
      'server/accountErasureHelpers.js',
      'server/garmentMediaHelpers.js',
      'server/storageAdapter.js',
      'src/utils/offlineSync.ts',
      'src/utils/accountDeletionLink.ts',
      'site/public/account-deletion/index.html',
    ],
    coverage: {
      e2e: ['tests/e2e/mobile-flows.spec.ts', 'tests/e2e/browser-account-deletion.spec.ts'],
      api: [
        'tests/api/accountErasureStoreGaps.test.ts',
        'tests/api/cbtAuthAndFeedback.test.ts',
        'tests/api/wave2AuthOAuthAndProfileHardening.test.ts',
        'tests/api/wave3AuthBillingErasureHardening.test.ts',
      ],
      unit: [
        'tests/unit/accountDeletionLink.test.ts',
        'tests/unit/p0FrontendFixes.test.ts',
        'tests/unit/wave3SecurityAndBillingHardening.test.ts',
      ],
    },
  },
  {
    id: 'UPM-ACCT-05',
    domain: 'account',
    priority: 'P0',
    titleKo: 'Google Gemini 전송 1회 동의 · 계정 설정에서 철회 (스토어 5.1.2(i))',
    titleEn: 'One-time Google Gemini Processing Consent & Withdrawal',
    actor: 'member',
    entry: {
      route: '/onboarding, /outfits',
      triggerLabelKo: '온보딩 사진 선택 또는 첫 AI 피팅 직전에 동의 화면 표시 (서버 428 AI_CONSENT_REQUIRED 응답 시에도 표시)',
      selector: '[data-ai-consent-modal="true"]',
    },
    steps: [
      '보내는 정보(얼굴 포함 사진·체형/프로필·옷 사진), 받는 곳(Google Gemini API, 설정에 따라 Vertex AI), 목적 안내',
      '[동의하고 계속] -> POST /api/auth/ai-consent { granted: true } 저장 후 원래 동작 계속',
      '[나중에] -> 전송하지 않음: 온보딩은 기기 피부톤 분석 + 직접 입력, AI 피팅은 플랫레이 룩북으로 대체',
      '계정 설정 [Google AI 처리 동의] 토글로 철회 (POST /api/auth/ai-consent { granted: false })',
    ],
    exit: {
      outcomeKo: 'users.ai_processing_consent_at 저장/해제, 동의 전에는 서버가 Gemini 호출을 차단',
      selector: '[data-ai-consent-toggle="true"][aria-checked]',
      apiEndpoints: ['POST /api/auth/ai-consent'],
    },
    sourceFiles: [
      'src/components/common/AiConsentModal.tsx',
      'src/components/common/AiConsentSettingRow.tsx',
      'src/components/common/aiConsentCopy.ts',
      'src/services/aiConsentGate.ts',
      'src/services/aiConsentService.ts',
      'server/aiProcessingConsent.js',
      'server/onboardingRoutes.js',
      'server/vtonRouter.js',
      'server/onboardingDemoAccount.js',
    ],
    coverage: {
      e2e: ['tests/e2e/user-process-map-journeys.spec.ts'],
      api: ['tests/api/aiProcessingConsent.test.ts', 'tests/api/googleAuth.test.ts'],
      unit: ['tests/unit/aiConsentGateAndNativeNotifications.test.ts'],
    },
  },
  {
    id: 'UPM-ACCT-06',
    domain: 'account',
    priority: 'P2',
    titleKo: '아이 프로필 관리 (보호자 계정 아래, 로그인 없음 · 기능 플래그)',
    titleEn: 'Parent-managed child profiles (no child logins, feature-flagged)',
    actor: 'member',
    entry: {
      route: '/api/child-profiles',
      triggerLabelKo: 'CHILD_PROFILES_ENABLED=1일 때만 열림(기본 꺼짐). 화면은 아직 없음',
    },
    steps: [
      '성인 계정으로 로그인한 보호자가 아이 프로필을 최대 5개 만듦(닉네임, 생년월 또는 연령대, 키·몸무게)',
      '사진·실명 등 허용 목록 밖 항목은 400으로 거절. 다른 보호자의 아이 프로필은 404',
      '아이별 AI 처리 동의는 PUT /ai-consent로 따로 기록(법정대리인 확인 + 국외 이전 안내 확인 둘 다 필요), DELETE로 철회',
      '계정 내보내기에 childProfiles 포함(플래그 켜진 동안)',
    ],
    exit: {
      outcomeKo: '보호자 본인의 아이 프로필만 조회·수정·삭제되고, 아이별 AI 동의 시각이 남음',
      apiEndpoints: [
        'GET /api/child-profiles',
        'POST /api/child-profiles',
        'GET /api/child-profiles/:id',
        'PATCH /api/child-profiles/:id',
        'DELETE /api/child-profiles/:id',
        'PUT /api/child-profiles/:id/ai-consent',
        'DELETE /api/child-profiles/:id/ai-consent',
      ],
    },
    sourceFiles: [
      'server/childProfileService.js',
      'server/routes/childProfileRoutes.js',
      'server/billingAndAccountRouter.js',
      'docs/CHILD_PROFILE_DESIGN.md',
    ],
    coverage: {
      e2e: [],
      api: ['tests/api/childProfiles.test.ts'],
      unit: [],
    },
  },
  {
    id: 'UPM-AI-02',
    domain: 'account',
    priority: 'P1',
    titleKo: 'ChatGPT · Claude 원격 MCP 커넥터 (OAuth 2.1 + PKCE S256 + Streamable HTTP)',
    titleEn: 'ChatGPT & Claude Remote MCP Connector (OAuth 2.1 + PKCE S256 + Streamable HTTP)',
    actor: 'member',
    entry: {
      route: '/stats, /oauth/authorize',
      triggerLabelKo: '계정 설정 AI 커넥터 패널의 MCP 카드에서 주소 복사 또는 외부 AI 앱 OAuth 승인 진입',
      selector: '[data-ai-mcp-card="true"]',
    },
    steps: [
      '계정 설정 AiConnectorSettingsPanel의 MCP 카드([data-ai-mcp-card="true"])에서 원격 엔드포인트([data-ai-mcp-endpoint="true"]) 확인 및 복사([data-ai-mcp-copy="true"])',
      '외부 AI 클라이언트가 RFC 9728(GET /.well-known/oauth-protected-resource) · RFC 8414(GET /.well-known/oauth-authorization-server) 메타 조회 후 동적 등록(POST /oauth/register) 및 GET /oauth/authorize 진입',
      'McpOAuthConsentModal([data-mcp-oauth-consent="true"])에서 권한 확인 후 [연결 승인]([data-mcp-oauth-approve="true"]) -> POST /api/ai/mcp/authorize 코드 발급 -> POST /oauth/token PKCE S256 토큰 교환(1h Access + 30d Rotating Refresh Token, 재사용 탐지 시 패밀리 일괄 폐기)',
      'POST /mcp Streamable HTTP JSON-RPC(알림 202 Accepted 포함)로 정적 a2ui://atelier/* 리소스 조회(resources/list · resources/read, 스코프 분리) 및 4종 도구(search_closet · get_outfit_recommendation · get_closet_stats · check_duplicate_candidate) 실행 시 기존 TextContent + A2UI 1.0 EmbeddedResource(application/a2ui+json, 15분 GCS Zone B V4 서명 URL 썸네일) 병행 반환 및 클라이언트 조회·해제(GET /api/ai/mcp/clients · DELETE /api/ai/mcp/clients/:tokenId · POST /oauth/revoke)',
    ],
    exit: {
      outcomeKo: 'OAuth 2.1 + PKCE S256 승인 모달([data-mcp-oauth-consent="true"])을 통해 외부 AI 앱 연결 완료, A2UI 1.0 리소스·서명 썸네일 병행 응답 및 설정에서 즉시 해제 가능',
      selector: '[data-mcp-oauth-consent="true"]',
      apiEndpoints: [
        'GET /.well-known/oauth-protected-resource',
        'GET /.well-known/oauth-authorization-server',
        'POST /oauth/register',
        'GET /oauth/authorize',
        'POST /api/ai/mcp/authorize',
        'POST /oauth/token',
        'POST /oauth/revoke',
        'POST /mcp',
        'GET /api/ai/mcp/clients',
        'DELETE /api/ai/mcp/clients/:tokenId',
      ],
    },
    sourceFiles: [
      'src/components/ai/AiConnectorSettingsPanel.tsx',
      'src/components/ai/McpOAuthConsentModal.tsx',
      'src/components/AccountSettingsSheet.jsx',
      'src/services/alwaysOnAiService.ts',
      'src/shared/outfitStylingEngine.js',
      'server/engine.js',
      'server/mcpA2uiBuilder.js',
      'server/mcpRemoteServer.js',
      'server/phase2Router.js',
      'server/start.js',
      'vite.config.ts',
      'worker/index.js',
    ],
    coverage: {
      e2e: ['tests/e2e/user-process-map-journeys.spec.ts'],
      api: [
        'tests/api/phase2AlwaysOnAiAndMcp.test.ts',
        'tests/api/a2uiWave4McpA2ui.test.ts',
      ],
      unit: ['tests/unit/phase2AlwaysOnAiAndMcp.test.ts'],
    },
  },

  // ==================== H. CBT 피드백 · 관리자 (6) ====================
  {
    id: 'UPM-OPS-01',
    domain: 'ops',
    priority: 'P1',
    titleKo: 'CBT 플로팅 구름 위젯 스크린샷 · 다중 이미지 버그/의견 제보',
    titleEn: 'CBT Floating Cloud Bug & Feedback Submission',
    actor: 'member',
    entry: {
      route: '/stats',
      triggerLabelKo: '화면 우측 하단 플로팅 구름 버튼 탭',
      selector: '[data-testid="cbt-cloud-fab"]',
    },
    steps: [
      '현재 화면 자동 캡처(WebGL 포함) 및 추가 이미지 첨부 가능',
      '카테고리·내용 입력 후 POST /api/cbt/feedback 전송',
    ],
    exit: {
      outcomeKo: 'POST /api/cbt/feedback 2xx 접수 완료 및 전송 확인 화면 표시',
      selector: '[data-testid="cbt-feedback-sheet"]',
      apiEndpoints: ['POST /api/cbt/feedback'],
    },
    sourceFiles: ['src/components/CbtFloatingCloudWidget.tsx', 'server/cbtFeedbackService.js'],
    coverage: {
      e2e: ['tests/e2e/user-process-map-journeys.spec.ts'],
      api: ['tests/api/cbtAuthAndFeedback.test.ts'],
      unit: ['tests/unit/cbtFloatingCloudWidget.test.ts'],
    },
  },
  {
    id: 'UPM-OPS-02',
    domain: 'ops',
    priority: 'P1',
    titleKo: '관리자 RBAC 권한 · CBT 초대코드 · 주간 가입자 재방문율 분석 (/admin)',
    titleEn: 'Admin RBAC, CBT Invite Codes & Cohort Analytics',
    actor: 'admin',
    entry: {
      route: '/admin',
      triggerLabelKo: '관리자 계정으로 하단 [Admin] 탭 진입',
      selector: '[data-admin-management-page="true"]',
    },
    steps: [
      '회원·역할별 메뉴/버튼 권한 매트릭스 토글 (PUT /api/admin/roles/:code/permissions)',
      'CBT 초대코드/허용 이메일 관리 및 퍼널·가입 주별 1일/7일/28일 이후 재방문율 조회',
    ],
    exit: {
      outcomeKo: '관리자 서브탭 전환 및 권한·CBT 정책 실시간 반영',
      selector: '[data-admin-subtab="analytics"]',
      apiEndpoints: ['GET /api/admin/roles', 'GET /api/admin/cbt-analytics'],
    },
    sourceFiles: [
      'src/components/AdminManagementView.jsx',
      'server/productAnalyticsService.js',
      'server/cbtGateService.js',
      'server/routes/adminCoreRoutes.js',
    ],
    coverage: {
      e2e: ['tests/e2e/user-process-map-journeys.spec.ts'],
      api: [
        'tests/api/wave2GrowthAndSync.test.ts',
        'tests/api/rbacSiteDemo.test.ts',
        'tests/api/wave2AuthOAuthAndProfileHardening.test.ts',
      ],
      unit: ['tests/unit/adminCbtPanels.test.ts'],
    },
  },
  {
    id: 'UPM-OPS-03',
    domain: 'ops',
    priority: 'P1',
    titleKo: '대표 정시 운영 브리핑(08:00·18:00 KST) 및 15분 장애 감시 알림',
    titleEn: 'Automated Founder Executive Briefing & Live Health Watchdog',
    actor: 'admin',
    entry: {
      route: '/api/ops/founder-briefing',
      triggerLabelKo: 'GCP Cloud Scheduler(OIDC) 또는 운영 토큰으로 정시 브리핑·15분 장애 감시 호출',
    },
    steps: [
      'Google OIDC ID 토큰(허용 SA·aud 검증) 또는 OPS_CRON_TOKEN·CBT_BATCH_API_TOKEN 인증',
      'GET /api/admin/cbt-feedback/daily-health CBT 일일 지표 조회 및 POST /api/ops/founder-briefing 슬롯별 멱등 이메일 발송',
      'POST /api/ops/health-watchdog 핵심 엔드포인트 15분 점검 및 장애 중복 차단·복구 알림 발송',
    ],
    exit: {
      outcomeKo: '브리핑 슬롯별 1회 발송(ops_briefing_dispatches) 및 장애·복구 상태 기록(ops_watchdog_state)',
      apiEndpoints: [
        'GET /api/admin/cbt-feedback/daily-health',
        'POST /api/ops/founder-briefing',
        'POST /api/ops/health-watchdog',
      ],
    },
    sourceFiles: [
      'server/opsBriefingRouter.js',
      'server/api.js',
      'scripts/send-founder-briefing-email.mjs',
    ],
    coverage: {
      e2e: ['tests/e2e/user-process-map-journeys.spec.ts'],
      api: ['tests/api/opsBriefingRouter.test.ts'],
      unit: ['tests/unit/founderBriefingAndAlerts.test.ts'],
    },
  },
  {
    id: 'UPM-OPS-04',
    domain: 'ops',
    priority: 'P1',
    titleKo: 'CBT A2UI 개선 방안 · 대표 1클릭 승인 · 자동 개발/배포 및 지표 진단',
    titleEn: 'CBT A2UI Triage, Founder 1-Click Approval, Auto Dev/Deploy & Analytics Brief',
    actor: 'admin',
    entry: {
      route: '/admin, /api/admin/cbt-feedback/:id/approve',
      triggerLabelKo: '브리핑 이메일 7일 서명 승인 링크 열람 또는 관리자 CBT 피드백함 승인 버튼 클릭',
      selector: '[data-cbt-approve-deploy-btn]',
    },
    steps: [
      'GET /api/admin/cbt-feedback/:id 단건 상세·개선 방안(triagePlan)·7일 HMAC 서명 승인 링크(approvalUrl) 조회 및 POST /api/admin/cbt-feedback/a2ui-triage로 A2UI 1.0 ApprovalActionCard·ChecklistGroup 카드([data-cbt-approval-a2ui="true"]) 생성',
      'GET /api/admin/cbt-analytics로 7단계 퍼널·7일 이후 재방문율·미승인 건수를 요약한 a2uiDiagnosticBrief([data-analytics-a2ui-brief="true"]) 확인 및 피드백함 바로가기 이동',
      '관리자 승인 카드 또는 GET /api/admin/cbt-feedback/:id/approve 읽기 전용 확인 페이지(프리페처 차단·무스크립트 CSP)에서 실행 모드(auto_deploy / pr_only) 또는 보류 선택',
      'POST /api/admin/cbt-feedback/:id/approve 승인·보류 기록 및 중복 실행 방지 후 .github/workflows/cbt-approved-dev-deploy.yml 호출 -> scripts/cbt-approved-dev-runner.mjs 코드 수정·검증·PR/배포 실행',
    ],
    exit: {
      outcomeKo:
        'A2UI 승인 카드·지표 진단 브리프가 표시되고, 승인·보류 상태 영속 저장 및 GitHub Actions 개발·배포 워크플로우 실행이 완료됨',
      selector: '[data-cbt-approval-block]',
      apiEndpoints: [
        'GET /api/admin/cbt-feedback/:id',
        'POST /api/admin/cbt-feedback/a2ui-triage',
        'GET /api/admin/cbt-feedback/:id/approve',
        'POST /api/admin/cbt-feedback/:id/approve',
        'GET /api/admin/cbt-analytics',
      ],
    },
    sourceFiles: [
      'server/api.js',
      'server/a2uiOpsBuilder.js',
      'server/cbtApprovalService.js',
      'server/cbtFeedbackService.js',
      'src/a2ui/AtelierOpsCards.tsx',
      'src/a2ui/A2uiSurfaceRenderer.tsx',
      'src/a2ui/AtelierCatalog.tsx',
      'src/a2ui/a2uiCatalogSpec.ts',
      'src/a2ui/a2uiPointer.ts',
      'src/a2ui/a2uiSurfaceStore.ts',
      'src/a2ui/a2uiValidator.ts',
      'src/styles/a2uiAtelier.css',
      'src/styles/a2uiOps.css',
      'src/components/AdminManagementView.jsx',
      'src/components/admin/AdminCbtA2uiBridge.ts',
      'src/components/admin/AdminCbtApprovalBlock.tsx',
      'src/components/admin/AdminCbtFeedbackPanel.tsx',
      'src/components/admin/AdminCbtAnalyticsPanel.tsx',
      'scripts/cbt-approved-dev-runner.mjs',
    ],
    coverage: {
      e2e: ['tests/e2e/user-process-map-journeys.spec.ts'],
      api: ['tests/api/cbtAuthAndFeedback.test.ts', 'tests/api/a2uiWave2OpsApi.test.ts'],
      unit: ['tests/unit/cbtApprovedDevRunner.test.ts', 'tests/unit/a2uiWave2OpsSurfaces.test.ts'],
    },
  },
  {
    id: 'UPM-OPS-05',
    domain: 'ops',
    priority: 'P1',
    titleKo: '자율 AI 가상 사옥 · CISA 2계층 의장 관제 · AIN Talk A2UI (/dev-office, 구 /dev)',
    titleEn: 'Autonomous AI HQ, Dual-Tier CISA Governance & AIN Talk A2UI (/dev-office, formerly /dev)',
    actor: 'guest',
    entry: {
      route: '/dev-office',
      triggerLabelKo: '/dev-office 경로 진입 (/dev는 임원실로 바뀜. 공개 투자자 쇼케이스 시뮬레이션 가동 및 상단 의장 관제 버튼 선택)',
      selector: '[data-devhq-root="ready"]',
    },
    steps: [
      'GET /api/dev-hq/state 및 GET /api/dev-hq/minutes 조회 -> Tier-1 공개 투자자 보호 모드(비공개 별칭·원시 재무 수치·내부 경로 서버 마스킹)로 3인 임원·13개 부서장(총 16인, 의결 가중치 18.0x) 로드 및 60FPS 아이소메트릭 캔버스([data-devhq-canvas="office-sim"]) 가동',
      '16인 리더 로스터 칩([data-devhq-actor-chip]) 포커스 및 하단 독 인스펙터([data-devhq-inspector="dock"]) 확인, 상단 스킨 토글([data-devhq-skin-btn="clay-diorama"], [data-devhq-skin-btn="pixel-tycoon"]) 전환 시 플로팅 팝오버([data-devhq-inspector="floating"]) 연동',
      '이사회 소집 버튼([data-devhq-convene-board="true"])으로 18.0x 전원 가중치 표결 시뮬레이션 실행 및 상단 의장 관제 버튼([data-devhq-chairman-trigger="true"])으로 CISA 2계층 인증 모달([data-devhq-modal="chairman"]) 오픈',
      'Google 의장 OAuth([data-devhq-oauth-login="google"] -> /api/auth/google/start?returnTo=/dev-office) 또는 X-Chairman-Token 상수 시간 검증 통과 시 Tier-2 관제 콘솔([data-devhq-tier2-unlocked="true"]) 잠금 해제 -> POST /api/dev-hq/chairman-command 지시 하달 및 2채널([iNVTRY CEO 직보] · [iNVTRY 전사 회의록]) 이메일 보고 발송(비인가 요청 403 차단)',
      '사내 메신저 AIN Talk([data-devhq-comms-btn="true"]) 오픈([data-devhq-aintalk="true"]) · 상단 투명도/다크모드 동기화 -> GET /api/dev-hq/ain-talk/messages 및 POST /api/dev-hq/ain-talk/stream(SSE + A2UI 1.0 카드, 폴백 POST /api/dev-hq/ain-talk/messages) 실행 -> Tier-1은 공개 지표 스트립([data-a2ui-component="AtelierMetricStrip"])·사옥 포커스 버튼만 노출(비공개 방·승인 카드 마스킹), Tier-2 의장은 인라인 승인 카드([data-a2ui-component="ApprovalActionCard"])로 1클릭 승인',
    ],
    exit: {
      outcomeKo:
        '2종 스킨 전환, 16인 리더 인스펙터, 18.0x 이사회 표결, CISA 2계층 의장 인증 게이트([data-devhq-modal="chairman"])와 AIN Talk SSE 스트리밍·A2UI 1.0 카드(Tier-1 E2E 마스킹·Tier-2 API 인라인 승인)가 정상 작동함',
      selector: '[data-devhq-modal="chairman"]',
      apiEndpoints: [
        'GET /api/dev-hq/state',
        'GET /api/dev-hq/minutes',
        'GET /api/dev-hq/dev-monitor',
        'POST /api/dev-hq/chairman-command',
        'GET /api/dev-hq/ain-talk/messages',
        'POST /api/dev-hq/ain-talk/messages',
        'POST /api/dev-hq/ain-talk/stream',
        'GET /api/dev-hq/ain-talk/agent-inbox',
        'POST /api/dev-hq/ain-talk/agent-reply',
        'GET /api/dev-hq/ain-talk/directives/:id/approve',
        'POST /api/dev-hq/ain-talk/directives/:id/approve',
        'GET /api/dev-hq/hq-retention/dry-run',
        'GET /api/dev-hq/returning-members',
      ],
    },
    sourceFiles: [
      'site/dev-office/index.html',
      'src/main.jsx',
      'src/dev-hq/main.tsx',
      'src/dev-hq/DevHqApp.tsx',
      'src/dev-hq/AinTalkWidget.tsx',
      'src/dev-hq/AinTalkMessageFeed.tsx',
      'src/dev-hq/ainTalkA2uiActions.ts',
      'src/dev-hq/ainTalkTypes.ts',
      'src/dev-hq/ChairmanCommandModal.tsx',
      'src/dev-hq/ChairmanDevDashboard.tsx',
      'src/dev-hq/HqRetentionDryRunPanel.tsx',
      'src/dev-hq/hqRetentionDryRunApi.ts',
      'src/dev-hq/ReturningMembersPanel.tsx',
      'server/memberReturnService.js',
      'src/dev-hq/CharacterAvatarSvg.tsx',
      'src/dev-hq/deskDecorCatalog.ts',
      'src/dev-hq/officeCanvasRenderer.ts',
      'src/dev-hq/officeSimEngine.ts',
      'src/dev-hq/devHqCopy.ts',
      'src/dev-hq/devHqTypes.ts',
      'src/dev-hq/devHq.css',
      'src/a2ui/AtelierOpsCards.tsx',
      'src/a2ui/A2uiSurfaceRenderer.tsx',
      'src/a2ui/AtelierCatalog.tsx',
      'src/a2ui/a2uiCatalogSpec.ts',
      'src/a2ui/a2uiPointer.ts',
      'src/a2ui/a2uiSurfaceStore.ts',
      'src/a2ui/a2uiValidator.ts',
      'src/styles/a2uiAtelier.css',
      'src/styles/a2uiOps.css',
      'server/a2uiOpsBuilder.js',
      'server/devHqRouter.js',
      'server/devHqReportMailer.js',
      'server/devHqRetentionPreview.js',
      'server/googleOAuthService.js',
      'server/routes/authOAuthRoutes.js',
      'worker/index.js',
    ],
    coverage: {
      e2e: ['tests/e2e/dev-hq-showcase.spec.ts'],
      api: ['tests/api/devHqRouter.test.ts', 'tests/api/a2uiWave2OpsApi.test.ts', 'tests/api/hqRetentionPreview.test.ts'],
      unit: ['tests/unit/devHqSimAndRedaction.test.ts', 'tests/unit/a2uiWave2OpsSurfaces.test.ts'],
    },
  },
  {
    id: 'UPM-OPS-06',
    domain: 'ops',
    priority: 'P1',
    titleKo: '화이트라벨 AI 사옥 플랫폼 OS · 구독 OAuth 워커 브리지 · 2단계 실전 실행 · 통합 인박스 · 1클릭 DB 발행 (/office-studio, /dev 임원실 = /dev-slice)',
    titleEn: 'White-Label Spatial AI HQ OS, Subscription-OAuth Worker Bridge, 2-Step Live Execution, Unified Inbox & 1-Click DB Publish',
    actor: 'admin',
    entry: {
      route: '/office-studio, /dev, /dev-slice',
      triggerLabelKo:
        '/office-studio에서 1~6인 동적 AI 사원·화이트라벨 팩을 1클릭 DB 발행하거나 /dev-slice 통합 인박스·직접 지시·구독 OAuth 워커 브리지로 6/6 인프라·실전 결재 집행',
      selector: '[data-testid="studio-publish-live-btn"]',
    },
    steps: [
      '/office-studio에서 OfficePackManifest v1.0(보행 구역·책상 장애물·임원 핀·벽면 로고·GitHub 저장소·프로브 URL·1~6인 동적 사원 로스터)을 편집하고 1클릭 DB 라이브 발행([data-testid="studio-publish-live-btn"] -> POST /api/office-platform/v1/tenants/:tenantId/pack, 선택적 1회성 테넌트 API 키 발급) 또는 실구동 프리뷰 실행',
      '/dev-slice/?tenant=<id> 진입 시 GET /api/office-platform/v1/tenants/:tenantId/{pack,state,integrations,stream,commands,worker/status}로 DB 영속·테넌트 격리 팩, 6/6 실측 커넥터(GitHub·Antigravity·Stitch·Gemini Browser·Cloudflare·GCP) 및 구독 OAuth 워커 상태([data-testid="slice-agent-oauth-status"]) 동기화, HUD 숨김(H)·브라우저 알림·동적 타이틀 배지 제공',
      '의장 로그인한 /dev에서 개발 현황판([data-testid="dev-board-strip"], 전체 보기 [data-testid="dev-board-panel"])이 GET /api/office-platform/v1/tenants/invtry-hq/dev-board로 GitHub PR·검사·병합·배포와 Claude 작업 목록을 측정 시각과 함께 30초마다 표시. 미로그인 방문자와 보기 링크 소지자에게는 [data-testid="dev-board-locked"]만 보이고(의장 계정이 아닌 로그인은 가려진 계정 이름과 이유, 다른 계정으로 로그인 안내), 읽지 못한 값은 0이 아니라 이유로 표시',
      '외부 AI·인프라 웹훅(/events·/mcp·/adapters/*) 및 실제 PR·CBT 승인 동기화(POST /api/office-platform/v1/tenants/:tenantId/sync-live-approvals)로 통합 인박스([data-testid="slice-inbox-drawer"])에 결재 대기 항목 수집 -> 2단계 안전 확인 모달([data-testid="inbox-confirm-modal"])에서 confirm:true로 POST /api/office-platform/v1/tenants/:tenantId/approvals/:approvalId/execute 실전 집행(GitHub Merge/Actions/CBT 승인)',
      '운영자가 빠른 지시 칩 또는 직접 지시 바([data-testid="slice-direct-command-input"])로 명령 하달 -> Pull 명령 큐 적재(office_poll_commands/ack)와 동시에 서버 Gemini 1차 임원 페르소나 브리핑(aiBrief)을 SSE로 즉시 수신 및 3자 릴레이 브리핑 재생',
      '구독 OAuth AI 워커 브리지(invtry-hq 전용 · DEV_HQ_WORKER_TOKEN 분리 권한): 워커가 POST /api/office-platform/v1/tenants/:tenantId/worker/heartbeat로 4엔진(OpenCode·Codex·Claude) 상태를 보고하고 POST /worker/claim으로 채팅·리뷰·개발 작업을 원자적으로 선점한 뒤 POST /worker/jobs/:jobId/progress 및 /complete로 진행 상황과 결과를 AIN Talk·SSE에 반영 (민감 경로 변경은 의장 1클릭 승인 카드 생성, 워커 오프라인·지연 시 원자적 취소 후 클라우드 Gemini 폴백)',
    ],
    exit: {
      outcomeKo:
        '1클릭 DB 발행·1~6인 동적 사원 배치·6/6 실측 커넥터·구독 OAuth AI 워커 작업 수령/진행/완료 보고·통합 인박스 2단계 확인 모달([data-testid="inbox-confirm-modal"]) 기반 실전 결재 집행 완료',
      selector: '[data-testid="slice-approval-card"]',
      apiEndpoints: [
        'GET /api/office-platform/v1/health',
        'GET /api/office-platform/v1/tenants/:tenantId/pack',
        'POST /api/office-platform/v1/tenants/:tenantId/pack',
        'GET /api/office-platform/v1/tenants/:tenantId/state',
        'GET /api/office-platform/v1/tenants/:tenantId/integrations',
        'GET /api/office-platform/v1/tenants/:tenantId/dev-board',
        'GET /api/office-platform/v1/tenants/:tenantId/stream',
        'POST /api/office-platform/v1/tenants/:tenantId/events',
        'POST /api/office-platform/v1/tenants/:tenantId/commands',
        'GET /api/office-platform/v1/tenants/:tenantId/commands',
        'POST /api/office-platform/v1/tenants/:tenantId/commands/:commandId/ack',
        'POST /api/office-platform/v1/tenants/:tenantId/approvals/:approvalId/execute',
        'POST /api/office-platform/v1/tenants/:tenantId/sync-live-approvals',
        'POST /api/office-platform/v1/tenants/:tenantId/mcp',
        'POST /api/office-platform/v1/tenants/:tenantId/adapters/github',
        'POST /api/office-platform/v1/tenants/:tenantId/adapters/cloudflare',
        'POST /api/office-platform/v1/tenants/:tenantId/adapters/gcp',
        'POST /api/office-platform/v1/tenants/:tenantId/adapters/agent-tool',
        'POST /api/office-platform/v1/tenants/:tenantId/telemetry/live-probe',
        'GET /api/office-platform/v1/tenants/:tenantId/worker/status',
        'POST /api/office-platform/v1/tenants/:tenantId/worker/heartbeat',
        'POST /api/office-platform/v1/tenants/:tenantId/worker/claim',
        'POST /api/office-platform/v1/tenants/:tenantId/worker/jobs/:jobId/progress',
        'POST /api/office-platform/v1/tenants/:tenantId/worker/jobs/:jobId/complete',
      ],
    },
    sourceFiles: [
      'site/office-studio/index.html',
      'site/office-studio/main.tsx',
      'site/dev/index.html',
      'site/dev-slice/index.html',
      'site/dev-slice/main.tsx',
      'src/office-platform/OfficeStudioEditorPage.tsx',
      'src/office-platform/officePackSchema.ts',
      'src/office-platform/defaultInvtryPack.ts',
      'public/office-packs/invtry-exec-pack.json',
      'public/office-packs/acme-ai-studio-pack.json',
      'src/dev-hq/exec-slice/ExecSuiteSlicePage.tsx',
      'src/dev-hq/exec-slice/OfficeIntegrationsDrawer.tsx',
      'src/dev-hq/exec-slice/DevLiveBoard.tsx',
      'src/dev-hq/exec-slice/useDevLiveBoard.ts',
      'server/devBoardService.js',
      'worker/devBoardTasks.js',
      'src/dev-hq/exec-slice/ApprovalCommandInboxDrawer.tsx',
      'src/dev-hq/exec-slice/execSliceActorInspectorView.tsx',
      'src/dev-hq/exec-slice/execSliceLiveEffects.ts',
      'src/dev-hq/exec-slice/execSuiteRenderer.ts',
      'src/dev-hq/exec-slice/officeCanvasOverlays.ts',
      'src/dev-hq/exec-slice/officeSoundscape.ts',
      'src/dev-hq/exec-slice/execAutonomousLife.ts',
      'src/dev-hq/exec-slice/execSuiteSceneData.ts',
      'src/dev-hq/exec-slice/boardroomSceneData.ts',
      'server/officePlatformRouter.js',
      'server/officePlatformAdapters.js',
      'server/officePlatformExecutor.js',
      'server/officeAgentBrainService.js',
      'server/officeWorkerCoordinator.js',
      'scripts/dev-hq-exec-worker.mjs',
      'scripts/dev-hq-exec-worker-lib.mjs',
      'server/dbAdapter.js',
      'server/api.js',
    ],
    coverage: {
      e2e: ['tests/e2e/officePlatform.spec.ts', 'tests/e2e/dev-exec-suite.spec.ts', 'tests/e2e/dev-live-board.spec.ts'],
      api: ['tests/api/officePlatformBridge.test.ts', 'tests/api/officeWorkerBridge.test.ts', 'tests/api/devBoardAccess.test.ts'],
      unit: [
        'tests/unit/officePackSchema.test.ts',
        'tests/unit/execSuiteSlice.test.ts',
        'tests/unit/stageCameraMathMobile.test.ts',
        'tests/unit/agentPulse.test.ts',
        'tests/unit/devHqOAuthWorker.test.ts',
        'tests/unit/devBoardService.test.ts',
      ],
    },
  },  {
    id: 'UPM-HQ-01',
    domain: 'account',
    priority: 'P1',
    titleKo: 'Mooncrew 가입·워크스페이스·권한·감사 로그·계정 내보내기/삭제 (/api/hq/v1, HQ_ENABLED 플래그)',
    titleEn: 'Mooncrew sign-up, workspaces, entitlements, audit log, account export and deletion',
    actor: 'member',
    entry: {
      route: '/api/hq/v1/auth/:provider/start',
      triggerLabelKo: 'HQ_ENABLED=1일 때 Google 또는 GitHub로 로그인 (옷장 앱과 별도 계정)',
    },
    steps: [
      'GET /api/hq/v1/auth/:provider/start → PKCE·nonce를 서명 쿠키(hq_oauth)에 담고 Google/GitHub 동의 화면으로 이동',
      'GET /api/hq/v1/auth/:provider/callback → state 검증·코드 교환 후 hq_users 생성, 첫 로그인이면 개인 워크스페이스(beta_free 권한: AI 6명·외형 재선택 1회·브리핑 5회·보관 7일) 생성, hq_session 쿠키 발급',
      'GET /api/hq/v1/me, POST /api/hq/v1/workspaces, POST /api/hq/v1/workspaces/:workspaceId/agents (7번째 AI는 HQ_ENTITLEMENT_MAX_AGENTS 403), 다른 테넌트 접근은 404',
      'GET /api/hq/v1/workspaces/:workspaceId/audit로 감사 로그 확인(비밀처럼 보이는 키는 저장 전 제거), GET /api/hq/v1/account/export로 내보내기, DELETE /api/hq/v1/account로 즉시 파기',
      '가입 관문: 신규 가입은 메일 인증·일회용 메일·GitHub 계정 나이로 0~100점을 매겨 감사 로그에 기록. HQ_SIGNUPS_PAUSED=1이면 신규만 /hq/?signup=paused, HQ_SIGNUP_RISK_BLOCK=1이면 50점 미만을 /hq/?signup=review로 돌려보냄(기존 사용자는 항상 로그인)',
      'IP당 분당 300건 제한(/health 제외, 넘으면 429 HQ_RATE_LIMITED). 스케줄러가 POST /api/hq/v1/internal/maintenance(OPS_CRON_TOKEN 또는 Cloud Scheduler OIDC)를 부르면 워크스페이스별 보관 기간(베타 7일)이 지난 감사·사용량·승인(대기 중이던 것 포함)과 만료 세션을 지우고 사용량 수집을 1회 실행. 워크스페이스 없는 감사 행은 계정 삭제 증빙만 90일, 가입 거절 기록은 7일 보관. CBT 배치 토큰으로는 실행 불가',
    ],
    exit: {
      outcomeKo: '플래그가 켜진 환경에서 가입·워크스페이스·AI 등록·감사 로그·내보내기·삭제가 테넌트 격리 상태로 동작 (플래그가 꺼지면 모든 경로 404)',
      apiEndpoints: [
        'GET /api/hq/v1/health',
        'GET /api/hq/v1/auth/:provider/start',
        'GET /api/hq/v1/auth/:provider/callback',
        'POST /api/hq/v1/auth/logout',
        'GET /api/hq/v1/me',
        'POST /api/hq/v1/workspaces',
        'GET /api/hq/v1/workspaces/:workspaceId',
        'GET /api/hq/v1/workspaces/:workspaceId/agents',
        'POST /api/hq/v1/workspaces/:workspaceId/agents',
        'GET /api/hq/v1/workspaces/:workspaceId/audit',
        'GET /api/hq/v1/account/export',
        'DELETE /api/hq/v1/account',
        'POST /api/hq/v1/internal/maintenance',
      ],
    },
    sourceFiles: [
      'server/hq/hqRouter.js',
      'server/hq/hqAuthRoutes.js',
      'server/hq/hqOAuthProviders.js',
      'server/hq/hqUserStore.js',
      'server/hq/hqWorkspaceService.js',
      'server/hq/hqEntitlements.js',
      'server/hq/hqAuditLog.js',
      'server/hq/hqAccountService.js',
      'server/hq/hqSchema.js',
      'server/hq/hqHttp.js',
      'server/hq/hqConfig.js',
      'server/hq/hqAbuseGuard.js',
      'server/hq/hqRetention.js',
      'server/hq/hqMaintenance.js',
      'src/hq/connect/ConnectPage.tsx',
      'src/hq/connect/signupNotice.ts',
      'server/api.js',
      'server/dbAdapter.js',
    ],
    coverage: {
      e2e: ['tests/e2e/hq-accounts.spec.ts'],
      api: ['tests/api/hqAccounts.test.ts', 'tests/api/hqAbuseRetention.test.ts'],
      unit: ['tests/unit/hqEntitlements.test.ts', 'tests/unit/hqAbuseGuard.test.ts'],
    },
  },  {
    id: 'UPM-HQ-02',
    domain: 'account',
    priority: 'P1',
    titleKo: 'Mooncrew MCP 연결: AI 외형 자기 선택·사용량 보고·승인 요청/결과·자기 상태 알림, 사용량 API 커넥터 (/api/hq/v1/mcp)',
    titleEn: 'Mooncrew MCP connection: AI self-chosen look, usage reports, approvals and usage-API connectors',
    actor: 'member',
    entry: {
      route: '/api/hq/v1/workspaces/:workspaceId/agents/:agentId/token',
      triggerLabelKo: 'HQ_ENABLED=1 워크스페이스 소유자가 AI별 MCP 토큰을 한 번 발급받아 Claude·Cursor 등에 붙여 넣음',
    },
    steps: [
      '/hq/ 연결 화면은 퀘스트 3단계(D3 픽셀 시안 2): ① 도구 고르기(ChatGPT는 준비 중) → ② 키 받기 후 그 도구용 한 줄을 복사·열기 → ③ AI가 처음 상태를 알리거나 일을 하면 10초 안에 "출근 완료"로 바뀜',
      'POST /api/hq/v1/workspaces/:workspaceId/agents/:agentId/token → hqa_ 토큰 1회 표시(no-store), 재발급 시 이전 토큰 폐기',
      'AI가 POST /api/hq/v1/mcp (Bearer)로 office_choose_appearance 호출 → 파츠 카탈로그 검증 후 제안 저장 → 사용자가 POST /api/hq/v1/workspaces/:workspaceId/agents/:agentId/appearance/accept로 확정(첫 선택 무료, 무료 재선택 1회, 이후 잠김)',
      'office_report_usage(일별 누적·범위 검증) 또는 커넥터(POST /api/hq/v1/workspaces/:workspaceId/connectors, 관리자 키 AES-256-GCM 암호화)로 사용량 수집 → GET /api/hq/v1/workspaces/:workspaceId/usage',
      'office_request_approval → 사용자가 GET /api/hq/v1/workspaces/:workspaceId/approvals에서 보고 POST /api/hq/v1/workspaces/:workspaceId/approvals/:approvalId/decision으로 1회 결정 → AI가 office_get_approval로 결과를 받아 자기 환경에서 실행(서버는 실행하지 않음)',
      'office_set_status(working·break·blocked + 80자 메모 + 선택 result 200자) → hq_agent_status에 AI당 한 줄로 덮어쓰고, 같은 트랜잭션(에이전트별 직렬화)으로 hq_agent_work_log에 작업 시작·종료·AI가 직접 적은 결과(resultReportedByAi 표시, 미검증)를 기록(감사 로그 미기록, 90일 보관·계정 내보내기/삭제 포함) → GET /api/hq/v1/workspaces/:workspaceId/work-log(멤버 조회, limit 1~200·before), GET agents의 reportedStatus, 실시간 agent.status(상태 값만, 메모·결과 제외)로 반영 (결정 D9)',
    ],
    exit: {
      outcomeKo: 'AI 한 명 = 토큰 하나 = 캐릭터 하나로 연결되고, 외형 제안·사용량·승인이 테넌트 격리 상태로 오감. 외부 워크스페이스는 서버 측 실행 없음',
      apiEndpoints: [
        'POST /api/hq/v1/mcp',
        'POST /api/hq/v1/workspaces/:workspaceId/agents/:agentId/token',
        'POST /api/hq/v1/workspaces/:workspaceId/agents/:agentId/appearance/accept',
        'GET /api/hq/v1/workspaces/:workspaceId/approvals',
        'POST /api/hq/v1/workspaces/:workspaceId/approvals/:approvalId/decision',
        'GET /api/hq/v1/workspaces/:workspaceId/usage',
        'GET /api/hq/v1/workspaces/:workspaceId/connectors',
        'POST /api/hq/v1/workspaces/:workspaceId/connectors',
        'DELETE /api/hq/v1/workspaces/:workspaceId/connectors/:connectorId',
        'GET /api/hq/v1/workspaces/:workspaceId/work-log',
      ],
    },
    sourceFiles: [
      'server/hq/hqMcp.js',
      'server/hq/hqConnectRoutes.js',
      'server/hq/hqAgentTokens.js',
      'server/hq/hqApprovals.js',
      'server/hq/hqAgentStatus.js',
      'server/hq/hqUsage.js',
      'server/hq/hqConnectors.js',
      'server/hq/usageCollectors/openaiUsage.js',
      'server/hq/usageCollectors/anthropicUsage.js',
      'server/hq/usageCollectors/runUsageCollection.js',
      'src/shared/hqAvatarCatalog.js',
      'server/officePlatformExecutor.js',
      'site/hq/main.tsx',
      'src/hq/connect/ConnectPage.tsx',
      'src/hq/connect/connectSnippets.ts',
      'src/hq/connect/hqConnectApi.ts',
      'src/hq/connect/ConnectQuest.tsx',
      'src/hq/connect/connectQuest.ts',
      'src/hq/hqCopy.ts',
      'src/hq/avatar/avatarCatalog.ts',
      'src/hq/avatar/avatarCompositor.ts',
    ],
    coverage: {
      e2e: ['tests/e2e/hq-connect-quest.spec.ts'],
      api: ['tests/api/hqConnect.test.ts', 'tests/api/hqAgentStatus.test.ts'],
      unit: ['tests/unit/hqConnectQuest.test.ts', 'tests/unit/hqUsageCollectors.test.ts', 'tests/unit/hqAvatarCatalog.test.ts', 'tests/unit/officeExecutorTenantGuard.test.ts', 'tests/unit/hqConnectSnippets.test.ts', 'tests/unit/hqAvatarCompositor.test.ts'],
    },
  },
  {
    id: 'UPM-HQ-03',
    domain: 'account',
    priority: 'P1',
    titleKo: 'Mooncrew 실시간: 60초 일회용 WebSocket 티켓과 워크스페이스별 Durable Object 방 (배포 전)',
    titleEn: 'Mooncrew realtime: 60-second single-use WebSocket tickets and one Durable Object room per workspace (not deployed)',
    actor: 'member',
    entry: {
      route: '/api/hq/v1/workspaces/:workspaceId/ws-ticket',
      triggerLabelKo: 'HQ_ENABLED=1, HQ_DO_INTERNAL_SIGNING_KEY·HQ_REALTIME_ORIGIN이 설정된 상태에서 HQ 앱이 사무실 화면을 열 때',
    },
    steps: [
      'POST /api/hq/v1/workspaces/:workspaceId/ws-ticket → 멤버에게 60초 일회용 티켓 발급(no-store). 설정이 없으면 200 { realtime: false } 응답 후 폴링 유지(503 없음)',
      '브라우저가 hq-realtime 워커 /ws에 접속하며 티켓을 Sec-WebSocket-Protocol(ticket.<t>)로 전달 → 워커가 서명·만료·출처 확인 → WorkspaceRoom이 티켓 jti를 소모(재사용 401)',
      '방이 최근 이벤트 200건을 hello로 보내고, resume(after)로 이어 받기. 클라이언트 메시지 소켓당 분당 120건·1KB 제한',
      'Express가 에이전트 생성·외형 제안/확정·승인 요청/결정·사용량 보고 때 HMAC 서명 이벤트를 /internal/workspaces/:id/events로 발송 → 워크스페이스당 분당 120건 제한 후 같은 방 소켓에만 전달',
      '로그아웃하면 각 워크스페이스에서 해당 세션의 연결만 닫도록 요청(4001). 다른 기기는 연결 유지',
      '계정 삭제 시 서버가 별도 서명 범위(revoke)로 /internal/workspaces/:id/revoke를 호출 → 방이 그 사용자의 소켓을 4003으로 닫음. 소켓은 최대 10분 후 새 티켓 필요(4001)',
    ],
    exit: {
      outcomeKo: '서버 여러 대에서도 같은 워크스페이스 사용자 모두가 같은 이벤트를 받고, URL에 영구 토큰이 실리지 않음. 실시간 장애는 DB 기록에 영향 없음',
      apiEndpoints: ['POST /api/hq/v1/workspaces/:workspaceId/ws-ticket'],
    },
    sourceFiles: [
      'server/hq/hqRealtime.js',
      'src/shared/hqRealtimeTicket.js',
      'workers/hq-realtime/src/router.js',
      'workers/hq-realtime/src/workspaceRoom.js',
      'workers/hq-realtime/src/index.js',
      'workers/hq-realtime/wrangler.toml',
    ],
    coverage: {
      e2e: ['tests/e2e/hq-realtime-ticket.spec.ts'],
      api: ['tests/api/hqRealtime.test.ts'],
      unit: ['tests/unit/hqRealtimeTicket.test.ts', 'tests/unit/hqWorkspaceRoom.test.ts'],
    },
  },
  {
    id: 'UPM-HQ-04',
    domain: 'account',
    priority: 'P2',
    titleKo: 'Mooncrew 참 뷰: AI 한 명을 크게 보고 스와이프로 바꾸며 승인·옷 이유·해금·활동 확인 (VITE_HQ_CHARM 플래그, 기본 꺼짐)',
    titleEn: 'Mooncrew Charm view: one AI up close, swipe to switch, approvals, look reason, unlocks and activity (VITE_HQ_CHARM flag, off by default)',
    actor: 'member',
    entry: {
      route: '/hq/?view=charm',
      triggerLabelKo: 'VITE_HQ_CHARM=1로 빌드하고 HQ_ENABLED=1인 서버에서 /hq/?view=charm을 열 때. 플래그가 없으면 /connect 화면이 그대로 열림',
    },
    steps: [
      '/me → 첫 워크스페이스의 agents·approvals(pending)·usage(14일)·audit(200건) 동시 조회. 뷰어는 audit 403이라 활동 없이 표시',
      'AI마다 상태 결정: 대기 승인 → APPROVAL_REQUEST(손 들기·말풍선·진동), 30분 안에 AI가 office_set_status로 직접 알린 상태가 있으면 그것을 따름(blocked → ALERT, 메모는 말풍선), 오늘 오류 → ALERT(걱정 얼굴·빨간 테두리), 15분 안 자기 활동 → WORKING(노트북), 그 외 BREAK(커피). 오늘 비용 $1 이상이고 이전 평균의 2배 초과면 지갑 표시',
      '좌우 스와이프나 위쪽 AI 목록으로 전환, 길게 누르면 인사 반응, 흔들면 놀람, 기울이면 시선 이동(iOS는 기울이기 켜기 버튼으로 권한 요청)',
      '승인 카드: 승인 또는 거절 → POST approvals/:id/decision(소유자·매니저만. 403·409·그 밖의 실패를 구분해 안내) 후 다시 불러오기. 나중에는 이 화면에서만 숨기고 서버 요청은 대기 그대로. 기다리는 동안 방울 터뜨리기',
      '두 손가락을 모으거나 사무실 전체 버튼 → 모든 AI 상태 그리드, 누르면 그 AI로 돌아옴',
      '레벨·연속 일수: 감사 로그(7일 보관)로 센 값과 서버 누적 카운터(agents[].progress) 중 큰 값을 씀. 승인 요청·옷 제안은 일 1건, 사용량 보고는 활동한 날로 셈. 마지막 활동이 어제보다 이전이면 연속 일수는 0',
    ],
    exit: {
      outcomeKo: 'AI 상태와 승인을 한 손으로 확인·결정. 플래그가 꺼진 기본 빌드에서는 기존 /connect 동작 그대로',
      apiEndpoints: [
        'GET /api/hq/v1/me',
        'GET /api/hq/v1/workspaces/:workspaceId/agents',
        'GET /api/hq/v1/workspaces/:workspaceId/approvals',
        'GET /api/hq/v1/workspaces/:workspaceId/usage',
        'GET /api/hq/v1/workspaces/:workspaceId/audit',
        'GET /api/hq/v1/workspaces/:workspaceId/agents/:agentId/avatar-pack',
        'POST /api/hq/v1/workspaces/:workspaceId/approvals/:approvalId/decision',
      ],
    },
    sourceFiles: [
      'site/hq/main.tsx',
      'src/hq/HqRoot.tsx',
      'src/hq/hqView.ts',
      'src/hq/charm/CharmPage.tsx',
      'src/hq/charm/charmViews.tsx',
      'src/hq/charm/CharmFigure.tsx',
      'src/hq/charm/charmPack.ts',
      'src/hq/avatar/PixelAvatar.tsx',
      'src/hq/avatar/pixelAvatar.ts',
      'src/hq/avatar/pixelAvatarPack.ts',
      'src/hq/avatar/pixelAvatarPackCache.ts',
      'src/hq/avatar/pixelCanvas.ts',
      'src/hq/avatar/pixelRig.ts',
      'src/hq/avatar/pixelBody.ts',
      'src/hq/avatar/pixelOutfits.ts',
      'src/hq/avatar/pixelHair.ts',
      'src/hq/avatar/pixelAccessory.ts',
      'src/hq/charm/useCharmGestures.ts',
      'src/hq/charm/charmModel.ts',
      'src/hq/charm/charmCopy.ts',
      'src/hq/charm/charmApi.ts',
      'src/hq/charm/charm.css',
      'server/hq/hqAgentProgress.js',
      'server/hq/hqConnectRoutes.js',
      'server/hq/hqMcp.js',
    ],
    coverage: {
      e2e: ['tests/e2e/hq-charm-flag.spec.ts'],
      api: ['tests/api/hqConnect.test.ts', 'tests/api/hqAccounts.test.ts', 'tests/api/hqAgentProgress.test.ts'],
      unit: [
        'tests/unit/hqCharmModel.test.ts',
        'tests/unit/hqView.test.ts',
        'tests/unit/hqPixelAvatar.test.ts',
        'tests/unit/hqPixelAvatarPack.test.ts',
        'tests/unit/hqPixelAvatarPackCache.test.ts',
      ],
    },
  },
  {
    id: 'UPM-HQ-05',
    domain: 'account',
    priority: 'P2',
    titleKo: 'Mooncrew 개인정보처리방침·이용약관 보기 (결정 D12: 초안 그대로 베타 게시, 한영 전환)',
    titleEn: 'Read the Mooncrew privacy policy and terms (decision D12: drafts published as-is for the beta, KR/EN switch)',
    actor: 'guest',
    entry: {
      route: '/hq/?view=privacy',
      triggerLabelKo: '/hq 연결 화면 아래 개인정보처리방침·이용약관 링크. 플래그 없이 항상 열림',
    },
    steps: [
      'docs/legal/hq의 마크다운을 빌드 때 그대로 묶어 별도 청크로 지연 로드 (문서와 화면이 어긋나지 않음)',
      '?lang=ko|en이 있으면 그 언어, 없으면 브라우저 언어. 위쪽 링크로 다른 언어 전환',
      '아직 채우지 않은 {{...}} 자리(운영자·주소·보호책임자·시행일·관할 법원)는 "확정 전"으로 표시. HTML 주입 없이 텍스트로만 렌더',
    ],
    exit: {
      outcomeKo: '로그인 없이 방침과 약관을 읽고 연결 화면으로 돌아감. 서버 호출 없음',
      apiEndpoints: [],
    },
    sourceFiles: [
      'src/hq/HqRoot.tsx',
      'src/hq/hqView.ts',
      'src/hq/legal/LegalPage.tsx',
      'src/hq/legal/legalMarkdown.ts',
      'src/hq/legal/legal.css',
      'src/hq/connect/ConnectPage.tsx',
      'docs/legal/hq/2027-01-04',
      'docs/legal/hq/2027-01-27',
      'docs/legal/hq/2027-02-02',
      'docs/legal/hq/PRIVACY_POLICY.ko.md',
      'docs/legal/hq/PRIVACY_POLICY.en.md',
      'docs/legal/hq/TERMS_OF_SERVICE.ko.md',
      'docs/legal/hq/TERMS_OF_SERVICE.en.md',
    ],
    coverage: {
      e2e: ['tests/e2e/hq-legal.spec.ts'],
      api: [],
      unit: ['tests/unit/hqLegal.test.ts', 'tests/unit/hqView.test.ts'],
    },
  },
  {
    id: 'UPM-HQ-06',
    domain: 'account',
    priority: 'P1',
    titleKo: 'Mooncrew 고객 사무실 — 임원실(/dev-slice)에 내 AI들이 앉아 일하는 모습 보기',
    titleEn: 'Mooncrew customer office: watch my AIs work in the executive suite (/dev-slice)',
    actor: 'member',
    entry: {
      route: '/dev-slice/?source=mooncrew',
      triggerLabelKo: '?source=mooncrew로 열 때만 켜짐. 없으면 기존 iNVTRY 임원실 그대로',
    },
    steps: [
      'HQ 세션 쿠키로 /me → 첫 워크스페이스의 AI 목록·대기 중 승인을 15초마다 읽음',
      '앞 3명은 임원 책상, 4~6번째는 대회의실 좌석. 벽 로고는 Mooncrew',
      'AI마다 사옥 직원 13명 중 겹치지 않는 3D 캐릭터를 배정(임원 3명은 제외, 새로고침해도 같은 얼굴)',
      '패널의 "캐릭터 고르기"에서 소유자·관리자가 AI별 캐릭터를 고르거나 "자동"으로 되돌림. 고른 캐릭터가 우선이고 나머지는 겹치지 않게 자동 배정. 변경은 감사 로그에 남고 계정 내보내기·삭제에 포함',
      'AI가 office_set_status로 알린 상태(30분 이내)를 책상 작업·에스프레소 휴식·경고로 보여 주고, 머리 위 상태 말풍선(작업·휴식·막힘·승인 요청·대기)으로 표시',
      'ws-ticket으로 실시간 소켓을 열어 변경 즉시 다시 읽음. 소켓이 없으면 15초, 있으면 60초 주기로 보강',
      '왼쪽 아래 패널에서 승인 요청을 바로 승인·거절(뷰어는 권한 안내). /hq 연결 화면의 "내 사무실 보기"로 진입',
      '공개 보기로 고정: 운영자 모드 전환, AIN Talk, office-platform 호출(상태·스트림·브레인·프로브) 모두 꺼짐',
    ],
    exit: {
      outcomeKo: '로그인 전이거나 HQ가 꺼져 있으면 빈 Mooncrew 사무실과 안내 문구. iNVTRY 임원·사내 데이터는 보이지 않음',
      apiEndpoints: [
        'GET /api/hq/v1/me',
        'GET /api/hq/v1/workspaces/:workspaceId/agents',
        'GET /api/hq/v1/workspaces/:workspaceId/approvals',
        'POST /api/hq/v1/workspaces/:workspaceId/approvals/:approvalId/decision',
        'POST /api/hq/v1/workspaces/:workspaceId/ws-ticket',
        'PUT /api/hq/v1/workspaces/:workspaceId/agents/:agentId/character',
      ],
    },
    sourceFiles: [
      'src/dev-hq/exec-slice/mooncrewOfficeBridge.ts',
      'src/dev-hq/exec-slice/MooncrewCharacterPicker.tsx',
      'src/dev-hq/exec-slice/mooncrewCharacterApi.ts',
      'src/shared/hqCrewCharacters.js',
      'server/hq/hqAgentCharacter.js',
      'server/hq/hqConnectRoutes.js',
      'src/dev-hq/exec-slice/useMooncrewOfficeSource.ts',
      'src/dev-hq/exec-slice/MooncrewOfficePanel.tsx',
      'src/dev-hq/exec-slice/execCrewSprites.ts',
      'src/dev-hq/exec-slice/execStatusChips.ts',
      'src/hq/connect/ConnectPage.tsx',
      'src/dev-hq/exec-slice/execSliceCoreState.ts',
      'src/dev-hq/exec-slice/execSliceLiveEffects.ts',
      'src/dev-hq/exec-slice/execSliceTopBarsView.tsx',
      'src/dev-hq/exec-slice/ExecSuiteSlicePage.tsx',
    ],
    coverage: {
      e2e: ['tests/e2e/hq-mooncrew-office.spec.ts'],
      api: ['tests/api/hqAgentCharacter.test.ts'],
      unit: ['tests/unit/mooncrewOfficeBridge.test.ts'],
    },
  },
]);

export function getJourneyById(id: string): UserProcessJourney | undefined {
  return USER_PROCESS_MAP.find((j) => j.id === id);
}

export interface UserProcessCoverageSummary {
  total: number;
  e2eCovered: number;
  apiOrUnitCovered: number;
  e2ePct: number;
  p0Total: number;
  p0E2eCovered: number;
  uncoveredE2eIds: string[];
  byDomain: Array<{
    domain: UserProcessDomainKey;
    code: string;
    labelKo: string;
    total: number;
    e2eCovered: number;
    apiOrUnitCovered: number;
  }>;
}

export function summarizeUserProcessCoverage(
  journeys: readonly UserProcessJourney[] = USER_PROCESS_MAP
): UserProcessCoverageSummary {
  const total = journeys.length;
  const e2eCovered = journeys.filter((j) => j.coverage.e2e.length > 0).length;
  const apiOrUnitCovered = journeys.filter(
    (j) => j.coverage.api.length > 0 || j.coverage.unit.length > 0
  ).length;
  const p0List = journeys.filter((j) => j.priority === 'P0');
  const p0E2eCovered = p0List.filter((j) => j.coverage.e2e.length > 0).length;
  const uncoveredE2eIds = journeys.filter((j) => j.coverage.e2e.length === 0).map((j) => j.id);

  const byDomain = USER_PROCESS_DOMAINS.map((d) => {
    const list = journeys.filter((j) => j.domain === d.key);
    return {
      domain: d.key,
      code: d.code,
      labelKo: d.labelKo,
      total: list.length,
      e2eCovered: list.filter((j) => j.coverage.e2e.length > 0).length,
      apiOrUnitCovered: list.filter(
        (j) => j.coverage.api.length > 0 || j.coverage.unit.length > 0
      ).length,
    };
  });

  return {
    total,
    e2eCovered,
    apiOrUnitCovered,
    e2ePct: total > 0 ? Math.round((e2eCovered / total) * 100) : 0,
    p0Total: p0List.length,
    p0E2eCovered,
    uncoveredE2eIds,
    byDomain,
  };
}

/**
 * Given a list of changed repo-relative file paths, returns all impacted UPM-IDs
 * for fast incremental Playwright execution (`npx playwright test --grep "..."`).
 */
export function findAffectedJourneyIds(
  changedFiles: readonly string[],
  journeys: readonly UserProcessJourney[] = USER_PROCESS_MAP
): string[] {
  const normalized = changedFiles
    .map((f) => String(f || '').replace(/\\/g, '/').replace(/^\.\//, '').trim())
    .filter(Boolean);
  if (normalized.length === 0) return [];

  const matched = new Set<string>();
  for (const j of journeys) {
    const related = [...j.sourceFiles, ...j.coverage.e2e, ...j.coverage.api, ...j.coverage.unit];
    for (const file of normalized) {
      if (
        file === 'src/contracts/userProcessMap.ts' ||
        related.some((ref) => file === ref || file.startsWith(`${ref}/`) || ref.startsWith(`${file}/`))
      ) {
        matched.add(j.id);
        break;
      }
    }
  }
  return Array.from(matched);
}

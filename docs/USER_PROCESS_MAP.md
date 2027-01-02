# iNVTRY 실행형 유저 프로세스 맵 (User Process Map)

> **자동 생성 정본 문서** — 원본은 [`src/contracts/userProcessMap.ts`](../src/contracts/userProcessMap.ts) 입니다. 직접 편집하지 말고 `npm run upm:sync`로 갱신하세요.
> **인터랙티브 시각화 뷰어**: [`docs/user-process-map.html`](./user-process-map.html) · **검증 명령**: `npm run upm:check` · **영향 E2E 타깃**: `npm run upm:affected`

## 1. 실시간 커버리지 요약

| 지표 | 현황 | 비고 |
| :--- | :---: | :--- |
| **전체 유저 여정** | **51개** | 8개 서비스 도메인 |
| **Playwright 브라우저 E2E 커버리지** | **49 / 51 (96%)** | P0 핵심 여정 15/15 E2E 완료 |
| **API · 단위 테스트 커버리지** | **51 / 51 (100%)** | 전 도메인 계약 검증 |
| **E2E 추가 보강 후보** | **2개** | `UPM-CLOSET-10`, `UPM-ACCT-06` |

## 2. 전체 서비스 유저 프로세스 다이어그램

```mermaid
flowchart TD
    START(["서비스 진입 (ainvtry.com / iOS · Android)"])
    HUB{"메인 4탭 허브 (Outfits · Closet · Calendar · Stats)"}
    subgraph DOM_A["A. 진입 · 인증 · 온보딩 (5개)"]
        UPM_AUTH_01["UPM-AUTH-01 [E2E] 이메일 OTP 인증 회원가입 · 로그인"]
        UPM_AUTH_02["UPM-AUTH-02 [E2E] Google / Apple OAuth 소셜 로그인 및 네이티브 안전 브라우저"]
        UPM_AUTH_03["UPM-AUTH-03 [E2E] 데모 옷장 게스트 체험 및 RBAC 권한 가드"]
        UPM_AUTH_04["UPM-AUTH-04 [E2E] 신규 회원 4단계 초기 온보딩 위자드"]
        UPM_AUTH_05["UPM-AUTH-05 [E2E] 공유 옷장 초대 링크 수락 (/invite/:token)"]
    end
    subgraph DOM_B["B. 내 옷장 · 의류 수집 (12개)"]
        UPM_CLOSET_01["UPM-CLOSET-01 [E2E] 앞·뒤 2장 촬영 AI 의류 등록 및 배경 정리"]
        UPM_CLOSET_02["UPM-CLOSET-02 [E2E] 일괄 다중 의류 업로드 (기존 사진 최대 10벌 큐)"]
        UPM_CLOSET_03["UPM-CLOSET-03 [E2E] 공식 상품 URL · 바코드 · 스크린샷 조회 (위시리스트 기본 · 옷장 저장 시 실물/영수증 확인)"]
        UPM_CLOSET_04["UPM-CLOSET-04 [E2E] 오프라인 매장 빠른 중복 판독 · 패스 절약 기록"]
        UPM_CLOSET_05["UPM-CLOSET-05 [E2E] 의류 상세 조회 · 정보 수정 · 삭제 (/item/:id)"]
        UPM_CLOSET_06["UPM-CLOSET-06 [E2E] 개인 · 공동 옷장 전환 및 가족·파트너 초대 관리"]
        UPM_CLOSET_07["UPM-CLOSET-07 [E2E] 라이브 카메라 실물 소유 인증 · 인벤토리 등급(Rarity) 필터"]
        UPM_CLOSET_08["UPM-CLOSET-08 [E2E] 아틀리에 마스터리 레벨업(Lv.1–99) · 3계열 스킬트리"]
        UPM_AI_01["UPM-AI-01 [E2E] Always-On 옷장 AI 채팅 & OpenRouter 1클릭 PKCE 연결"]
        UPM_AUTHGUARD_01["UPM-AUTHGUARD-01 [E2E] 정가품 검사 신청 & 정품 인증서 발급 (LegitGrails 글로벌 + 국내 제휴 선택형 · 라이브 다각도 촬영)"]
        UPM_CLOSET_09["UPM-CLOSET-09 [E2E] 이 옷의 시작과 끝 (구매 · 착용 · 세탁 · 수선 · 넘겨주기 기록)"]
        UPM_CLOSET_10["UPM-CLOSET-10 [API] 착장 사진이나 주문 화면에서 등록할 옷 찾기 (서버 전용)"]
    end
    subgraph DOM_C["C. AI 피팅 스튜디오 (6개)"]
        UPM_STUDIO_01["UPM-STUDIO-01 [E2E] 평면 룩북(Flat-Lay) 다중 레이어 조합 · 코디 저장"]
        UPM_STUDIO_02["UPM-STUDIO-02 [E2E] 360도 AI VTON 비동기 합성 · 중복 락 · 실패 자동 환불"]
        UPM_STUDIO_03["UPM-STUDIO-03 [E2E] 실시간 날씨 다이내믹 아일랜드 · 스트리트뷰 무대 연출 및 Look 1/2 3종 AI 코디 추천"]
        UPM_STUDIO_04["UPM-STUDIO-04 [E2E] 배경 스토어 · 풀스크린 3D 4막 시네마틱 뽑기 · 10스택 확정 프리즘 합성 및 클라우드 동기화"]
        UPM_STUDIO_05["UPM-STUDIO-05 [E2E] 10사과(APPLE 10) 3D/2D 미니게임 플레이 (/minigame)"]
        UPM_STUDIO_06["UPM-STUDIO-06 [E2E] 오늘 아침 코디 확인과 한 번에 착용 기록"]
    end
    subgraph DOM_D["D. 캘린더 · 여행 패킹 (3개)"]
        UPM_CAL_01["UPM-CAL-01 [E2E] OOTD 일자별 착용 기록 추가 · 원자적 수정 · 삭제"]
        UPM_CAL_02["UPM-CAL-02 [E2E] 캘린더 일일 출석 체크(+10 i) 및 .ics 외부 캘린더 내보내기"]
        UPM_CAL_03["UPM-CAL-03 [E2E] AI 여행 패킹 리스트 생성 · 체크 · 관리"]
    end
    subgraph DOM_E["E. 리포트 · 리셀 · 제휴 (4개)"]
        UPM_STATS_01["UPM-STATS-01 [E2E] 내 옷장 리포트(중복방지 절약액 · 활용률 · 결품 위시 담기)"]
        UPM_STATS_02["UPM-STATS-02 [E2E] 옷장 빈틈 제휴 탐색 시트 · 위시 저장 후 스튜디오 이동"]
        UPM_STATS_03["UPM-STATS-03 [E2E] 잠자는 옷 리셀 판매 키트(당근·번개·KREAM) & OOTD 공유 카드"]
        UPM_STATS_04["UPM-STATS-04 [E2E] 온디바이스 얼굴 피부톤 분석(0B 업로드) · 체형 프로필 저장"]
    end
    subgraph DOM_F["F. 의류 케어 · 데이터 백업 (2개)"]
        UPM_CARE_01["UPM-CARE-01 [E2E] 스마트 세탁 바구니 코스 분류 · 주변 세탁소 지도 · 소재 가이드 연동"]
        UPM_CARE_02["UPM-CARE-02 [E2E] 환절기 의류 케어 체크리스트 · 방문수거 · JSON/CSV/룩북 백업"]
    end
    subgraph DOM_G["G. 구독 · 계정 · 알림 · PIPA 삭제 (13개)"]
        UPM_ACCT_01["UPM-ACCT-01 [E2E] iNVTRY Pro 기간 결제/해지 · 자동 갱신 없음 및 환불 안내 · 네이티브 IAP 3.1.1 가드"]
        UPM_ACCT_02["UPM-ACCT-02 [E2E] 매일 07:30 날씨 코디 웹푸시 알림 설정 (잠자는 옷 주간 알림은 준비 중)"]
        UPM_ACCT_03["UPM-ACCT-03 [E2E] 비밀번호 변경 · Google 계정 연동/해제 · 화면 테마/투명도 조정"]
        UPM_ACCT_04["UPM-ACCT-04 [E2E] 계정 및 모든 개인 데이터 즉시 영구 삭제 (PIPA / 스토어 5.1.1)"]
        UPM_ACCT_05["UPM-ACCT-05 [E2E] Google Gemini 전송 1회 동의 · 계정 설정에서 철회 (스토어 5.1.2(i))"]
        UPM_ACCT_06["UPM-ACCT-06 [API] 아이 프로필 관리 (보호자 계정 아래, 로그인 없음 · 기능 플래그)"]
        UPM_AI_02["UPM-AI-02 [E2E] ChatGPT · Claude 원격 MCP 커넥터 (OAuth 2.1 + PKCE S256 + Streamable HTTP)"]
        UPM_HQ_01["UPM-HQ-01 [E2E] Mooncrew 가입·워크스페이스·권한·감사 로그·계정 내보내기/삭제 (/api/hq/v1, HQ_ENABLED 플래그)"]
        UPM_HQ_02["UPM-HQ-02 [E2E] Mooncrew MCP 연결: AI 외형 자기 선택·사용량 보고·승인 요청/결과·자기 상태 알림, 사용량 API 커넥터 (/api/hq/v1/mcp)"]
        UPM_HQ_03["UPM-HQ-03 [E2E] Mooncrew 실시간: 60초 일회용 WebSocket 티켓과 워크스페이스별 Durable Object 방 (배포 전)"]
        UPM_HQ_04["UPM-HQ-04 [E2E] Mooncrew 참 뷰: AI 한 명을 크게 보고 스와이프로 바꾸며 승인·옷 이유·해금·활동 확인 (VITE_HQ_CHARM 플래그, 기본 꺼짐)"]
        UPM_HQ_05["UPM-HQ-05 [E2E] Mooncrew 개인정보처리방침·이용약관 보기 (결정 D12: 초안 그대로 베타 게시, 한영 전환)"]
        UPM_HQ_06["UPM-HQ-06 [E2E] Mooncrew 고객 사무실 — 임원실(/dev-slice)에 내 AI들이 앉아 일하는 모습 보기"]
    end
    subgraph DOM_H["H. CBT 피드백 · 관리자 (6개)"]
        UPM_OPS_01["UPM-OPS-01 [E2E] CBT 플로팅 구름 위젯 스크린샷 · 다중 이미지 버그/의견 제보"]
        UPM_OPS_02["UPM-OPS-02 [E2E] 관리자 RBAC 권한 · CBT 초대코드 · 주간 가입자 재방문율 분석 (/admin)"]
        UPM_OPS_03["UPM-OPS-03 [E2E] 대표 정시 운영 브리핑(08:00·18:00 KST) 및 15분 장애 감시 알림"]
        UPM_OPS_04["UPM-OPS-04 [E2E] CBT A2UI 개선 방안 · 대표 1클릭 승인 · 자동 개발/배포 및 지표 진단"]
        UPM_OPS_05["UPM-OPS-05 [E2E] 자율 AI 가상 사옥 · CISA 2계층 의장 관제 · AIN Talk A2UI (/dev-office, 구 /dev)"]
        UPM_OPS_06["UPM-OPS-06 [E2E] 화이트라벨 AI 사옥 플랫폼 OS · 구독 OAuth 워커 브리지 · 2단계 실전 실행 · 통합 인박스 · 1클릭 DB 발행 (/office-studio, /dev 임원실 = /dev-slice)"]
    end
    START --> DOM_A
    DOM_A --> HUB
    HUB --> DOM_B
    HUB --> DOM_C
    HUB --> DOM_D
    HUB --> DOM_E
    DOM_B --> DOM_F
    DOM_E --> DOM_C
    HUB --> DOM_G
    HUB --> DOM_H
```

## 3. 도메인별 시작점(Entry) · 끝점(Exit) · 테스트 임플란트 매트릭스

### A. 진입 · 인증 · 온보딩 (5/5 E2E)

| UPM-ID | 우선순위 | 여정 | 시작점 (Entry) | 끝점 (Exit) | 임플란트 테스트 |
| :--- | :---: | :--- | :--- | :--- | :--- |
| `UPM-AUTH-01` | **P0** | 이메일 OTP 인증 회원가입 · 로그인 | `/?auth=1`<br/>로그인 화면에서 이메일 인증 코드 발송 및 가입/로그인 제출 | 인증 세션 저장 후 메인 스튜디오(/) 안착 | **E2E**: `login-3d-silk.spec.ts`, `mobile-flows.spec.ts`<br/>API/Unit: `cbtAuthAndFeedback.test.ts`, `wave5LiveWiringAndLocks.test.ts` |
| `UPM-AUTH-02` | **P0** | Google / Apple OAuth 소셜 로그인 및 네이티브 안전 브라우저 | `/?auth=1&stage=auth`<br/>로그인 화면(인트로 시작하기 통과 후)에서 Google 또는 Apple 계속하기 버튼 선택<br/>`#google-sign-in-btn` | 소셜 계정 세션 발급 및 인증된 앱 메인 진입 | **E2E**: `user-process-map-journeys.spec.ts`<br/>API/Unit: `googleAuth.test.ts`, `wave4PushScaleAndAuth.test.ts` |
| `UPM-AUTH-03` | **P1** | 데모 옷장 게스트 체험 및 RBAC 권한 가드 | `/`<br/>로그인 없이 데모 옷장 체험 진입 또는 ?demo_vton=1 진입 | 로그인 장벽 없이 피팅·옷장 핵심 경험 제공 및 비인가 변경 차단 | **E2E**: `inclusive-isometric-vton.spec.ts`, `mobile-flows.spec.ts`<br/>API/Unit: `rbacSiteDemo.test.ts`, `wave3AuthBillingErasureHardening.test.ts` |
| `UPM-AUTH-04` | **P1** | 신규 회원 4단계 초기 온보딩 위자드 | `/`<br/>최초 가입 직후 온보딩 게이트 자동 오픈<br/>`[data-onboarding-gate="true"]` | onboardingCompleted=true 저장 후 온보딩 모달 종료 및 맞춤형 스튜디오 안착 | **E2E**: `user-process-map-journeys.spec.ts`<br/>API/Unit: `profileHandednessVton.test.ts`, `onboardingStarterCapsule.test.ts` |
| `UPM-AUTH-05` | **P1** | 공유 옷장 초대 링크 수락 (/invite/:token) | `/invite/:token`<br/>가족·파트너가 보낸 초대 링크 진입 (비로그인 시 이메일 가입 후 수락)<br/>`[data-invite-accept-btn="true"]` | 공동 옷장 멤버 합류 완료 및 초대 오버레이 종료 후 옷장 스위처 반영 | **E2E**: `user-process-map-journeys.spec.ts`<br/>API/Unit: `sharedClosetAndWishlist.test.ts`, `appRouter.test.ts` |

### B. 내 옷장 · 의류 수집 (11/12 E2E)

| UPM-ID | 우선순위 | 여정 | 시작점 (Entry) | 끝점 (Exit) | 임플란트 테스트 |
| :--- | :---: | :--- | :--- | :--- | :--- |
| `UPM-CLOSET-01` | **P0** | 앞·뒤 2장 촬영 AI 의류 등록 및 배경 정리 | `/closet`<br/>내 옷장 (+) 의류 등록 버튼 선택 | 내 옷장 그리드에 신규 의류 카드 노출 및 상세 시트 연결<br/>`[data-garment-id]` | **E2E**: `garment-registration-flow.spec.ts`, `mobile-flows.spec.ts`<br/>API/Unit: `garmentMetadataCrud.test.ts`, `wave1CoreFixes.test.ts` |
| `UPM-CLOSET-02` | **P1** | 일괄 다중 의류 업로드 (기존 사진 최대 10벌 큐) | `/closet`<br/>옷장 툴바 [일괄 등록] 버튼 탭<br/>`[data-batch-upload-btn="true"]` | 배치 시트 종료 및 신규 등록 의류 카드가 옷장 그리드에 반영<br/>`[data-garment-id]` | **E2E**: `user-process-map-journeys.spec.ts`<br/>API/Unit: `wave1RetentionCore.test.ts`, `wave1CoreFixes.test.ts` |
| `UPM-CLOSET-03` | **P1** | 공식 상품 URL · 바코드 · 스크린샷 조회 (위시리스트 기본 · 옷장 저장 시 실물/영수증 확인) | `/closet`<br/>의류 등록 시 공식 상품 정보로 등록(NewAcquisitionWizard) 선택<br/>`[data-acq-entry="new_acquisition"]` | 공식 메타데이터가 잠금 보존된 의류 레코드 생성 및 그리드 반영<br/>`[data-garment-id]` | **E2E**: `user-process-map-journeys.spec.ts`<br/>API/Unit: `wave1RetentionCore.test.ts`, `sharedClosetAndWishlist.test.ts` |
| `UPM-CLOSET-04` | **P0** | 오프라인 매장 빠른 중복 판독 · 패스 절약 기록 | `/closet`<br/>옷장 상단 [매장 중복 확인] 버튼 탭<br/>`[data-store-quick-check-btn="true"]` | 중복 판독 모달·A2UI 1.0 비교 브리프·이력 패널 정상 동작 및 절약액 통계 반영<br/>`[data-store-quick-check-modal="true"]` | **E2E**: `user-process-map-journeys.spec.ts`, `a2ui-wave3-decision-sheets.spec.ts`<br/>API/Unit: `wave1RetentionCore.test.ts`, `a2uiWave3DecisionApi.test.ts` |
| `UPM-CLOSET-05` | **P0** | 의류 상세 조회 · 정보 수정 · 삭제 (/item/:id) | `/closet`<br/>옷장 그리드에서 의류 카드 탭<br/>`[data-garment-id]` | 수정 사항 즉시 반영 또는 삭제 후 그리드에서 제거 | **E2E**: `mobile-flows.spec.ts`, `garment-registration-flow.spec.ts`<br/>API/Unit: `garmentMetadataCrud.test.ts`, `wave3AuthBillingErasureHardening.test.ts` |
| `UPM-CLOSET-06` | **P1** | 개인 · 공동 옷장 전환 및 가족·파트너 초대 관리 | `/closet`<br/>내 옷장 헤더 옷장 전환 드롭다운 또는 공동 옷장 공유 버튼 탭<br/>`[data-open-shared-closet-btn="true"]` | 개인 보유 옷장 및 공동 옷장 전환·초대 링크 발급·멤버 동기화 완료 | **E2E**: `user-process-map-journeys.spec.ts`<br/>API/Unit: `sharedClosetAndWishlist.test.ts`, `closetService.test.ts` |
| `UPM-CLOSET-07` | **P1** | 라이브 카메라 실물 소유 인증 · 인벤토리 등급(Rarity) 필터 | `/closet`<br/>내 옷장 등급 필터·의류 등록 라이브 촬영 또는 상세 시트 [라이브 실물 인증] 버튼 탭<br/>`[data-rarity-filter-bar="true"]` | 실물 소유 인증 완료(possession_verified=true) 및 인벤토리 등급 프레임([data-inventory-grade="magic"])·필터 반영<br/>`[data-inventory-grade="magic"]` | **E2E**: `user-process-map-journeys.spec.ts`<br/>API/Unit: `phase1PossessionAndProgression.test.ts`, `inventoryRarityAndProgression.test.ts` |
| `UPM-CLOSET-08` | **P1** | 아틀리에 마스터리 레벨업(Lv.1–99) · 3계열 스킬트리 | `/closet`<br/>내 옷장 상단 [Lv.X · SP] 마스터리 배지 또는 레벨업 토스트 [스킬트리] 버튼 탭<br/>`[data-atelier-mastery-trigger="true"]` | 아틀리에 마스터리 시트에서 스킬 해금·칭호 변경·초기화가 서버와 실시간 동기화됨<br/>`[data-atelier-mastery-sheet="true"]` | **E2E**: `user-process-map-journeys.spec.ts`<br/>API/Unit: `phase1PossessionAndProgression.test.ts`, `inventoryRarityAndProgression.test.ts` |
| `UPM-AI-01` | **P1** | Always-On 옷장 AI 채팅 & OpenRouter 1클릭 PKCE 연결 | `/closet`<br/>하단 탭바 Stats 오른쪽 [AI] 버튼([data-bottom-ai-chat-btn="true"]) 또는 내 옷장 상단 [옷장 AI] 버튼 탭<br/>`[data-closet-ai-trigger="true"]` | 하단 독 [AI] 버튼으로 옷장 AI를 열어 POST /api/ai/closet-chat/stream A2UI 1.0 선언형 서피스(Polished Variant A 2x2 AtelierOutfitCard 퀵스왑 ⇄·스튜디오 멀티 피팅 equipOutfitInStudio·코디 저장·착용 기록, DuplicateVerdictCard, 고정 보정 칩 [data-closet-ai-refinement-rail="true"])를 스트리밍하고, a2ui_messages_json 세션 저장·복원 및 OpenRouter PKCE 대화가 가능<br/>`[data-closet-ai-sheet="true"]` | **E2E**: `user-process-map-journeys.spec.ts`<br/>API/Unit: `phase2AlwaysOnAiAndMcp.test.ts`, `a2uiWave1StreamAndPersistence.test.ts` |
| `UPM-AUTHGUARD-01` | **P1** | 정가품 검사 신청 & 정품 인증서 발급 (LegitGrails 글로벌 + 국내 제휴 선택형 · 라이브 다각도 촬영) | `/closet`<br/>내 옷장 보유 의류 상세 시트(/item/:id)에서 [정가품 검사 신청] 버튼 탭<br/>`[data-open-authenticity-guard-btn="true"]` | 정가품 검사 신청 모달([data-authenticity-guard-modal="true"])에서 라이브 4컷 촬영·결제·접수가 완료되고, 정품 인증서 시트([data-authenticity-certificate-sheet="true"])에서 디지털 인증서·추가 촬영·희귀도 승격·각인까지 확인됨<br/>`[data-authenticity-guard-modal="true"]` | **E2E**: `user-process-map-journeys.spec.ts`<br/>API/Unit: `phase3AuthenticityGuard.test.ts`, `phase3AuthenticityGuard.test.ts` |
| `UPM-CLOSET-09` | **P1** | 이 옷의 시작과 끝 (구매 · 착용 · 세탁 · 수선 · 넘겨주기 기록) | `/item/:id`<br/>보유 의류 상세 시트 상단 [이 옷의 시작과 끝] 행 탭<br/>`[data-open-garment-life-btn="true"]` | 옷별 기록 타임라인 조회·추가·삭제 및 개인정보 없는 내보내기 미리보기가 동작함<br/>`[data-garment-life-sheet="true"]` | **E2E**: `garment-life.spec.ts`<br/>API/Unit: `garmentChangeHistory.test.ts`, `garmentLife.test.ts` |
| `UPM-CLOSET-10` | **P1** | 착장 사진이나 주문 화면에서 등록할 옷 찾기 (서버 전용) | `/api/auth/quota`<br/>로그인한 회원이 multiAdd로 여러 벌 등록 기능을 사용할 수 있는지 확인 | 사진과 분석 결과를 저장하지 않고 후보와 중복 여부를 반환함. 따로 등록한 주문 화면 정보는 영수증 인증으로 인정하지 않음 | **E2E**: _미커버_<br/>API/Unit: `multiGarmentIngest.test.ts`, `orderScreenshotProof.test.ts` |

### C. AI 피팅 스튜디오 (6/6 E2E)

| UPM-ID | 우선순위 | 여정 | 시작점 (Entry) | 끝점 (Exit) | 임플란트 테스트 |
| :--- | :---: | :--- | :--- | :--- | :--- |
| `UPM-STUDIO-01` | **P0** | 평면 룩북(Flat-Lay) 다중 레이어 조합 · 코디 저장 | `/`<br/>피팅 스튜디오 하단 서랍에서 상의·하의·아우터·신발·액세서리 장착 | 착장 조합 저장 완료 및 캘린더·히스토리에서 즉시 재사용 가능 | **E2E**: `inclusive-isometric-vton.spec.ts`, `vton-2d-viewer.spec.ts`<br/>API/Unit: `garmentMetadataCrud.test.ts`, `vtonUiRefinements.test.ts` |
| `UPM-STUDIO-02` | **P0** | 360도 AI VTON 비동기 합성 · 중복 락 · 실패 자동 환불 | `/`<br/>피팅 스튜디오에서 AI 가상 피팅 실행 및 8각도 회전 탐색 | 8각도 포토리얼 피팅 결과 렌더링, 2-Tier 고속 프리뷰·계측 또는 실패 시 크레딧 손실 0원 복구 | **E2E**: `inclusive-isometric-vton.spec.ts`, `vton-2d-viewer.spec.ts`<br/>API/Unit: `wave3VtonJobsAndBilling.test.ts`, `wave5LiveWiringAndLocks.test.ts` |
| `UPM-STUDIO-03` | **P1** | 실시간 날씨 다이내믹 아일랜드 · 스트리트뷰 무대 연출 및 Look 1/2 3종 AI 코디 추천 | `/`<br/>스튜디오 상단 날씨 캡슐 400ms 길게 누르기·빠른 탭(첫 방문 힌트 포함), 장소 검색, AI 코디 추천 버튼 또는 오후 8시 내일 코디 팝업 선택<br/>`[data-atelier-weather-capsule="true"]` | 제자리 확장 날씨 아일랜드([data-weather-island-expanded="true"])와 날씨 레이어([data-effective-weather]), Look 1/2 (1·2·3번) AI 착장 및 전체·아이템별 선정 이유 팝업이 즉시 반영됨<br/>`[data-weather-island-expanded="true"]` | **E2E**: `mobile-flows.spec.ts`, `inclusive-isometric-vton.spec.ts`, `vton-2d-viewer.spec.ts`, `a2ui-wave3-decision-sheets.spec.ts`, `outfits-basket-and-new-day.spec.ts`<br/>API/Unit: `garmentMetadataCrud.test.ts`, `weatherLookVariantsPaywall.test.ts` |
| `UPM-STUDIO-04` | **P2** | 배경 스토어 · 풀스크린 3D 4막 시네마틱 뽑기 · 10스택 확정 프리즘 합성 및 클라우드 동기화 | `/`<br/>스튜디오 배경 스토어 버튼 선택<br/>`[data-open-store-btn="true"]` | 획득한 배경 인벤토리 스택·확정 프리즘·잔여 재화(i)·선택 착용 상태가 서버 거래 원장(version CAS)과 일치하게 반영 완료<br/>`[data-store-draw-result="true"]` | **E2E**: `mobile-flows.spec.ts`<br/>API/Unit: `wave2GrowthAndSync.test.ts`, `waveCEconomyLedgerAndAttendance.test.ts` |
| `UPM-STUDIO-05` | **P2** | 10사과(APPLE 10) 3D/2D 미니게임 플레이 (/minigame) | `/minigame`<br/>/minigame 경로 진입 후 게임 시작 버튼 클릭 | 오류 없이 보드 인터랙션 및 점수 갱신 완료 | **E2E**: `minigame-apple-3d.spec.ts`<br/>API/Unit: `fruitBoxEngine.test.ts`, `fruitBoxStorage.test.ts` |
| `UPM-STUDIO-06` | **P1** | 오늘 아침 코디 확인과 한 번에 착용 기록 | `/`<br/>오전 5시부터 10시 59분 자동 오픈 또는 날씨 아일랜드 내 [오늘 아침 코디 보기] 버튼 선택<br/>`[data-open-morning-look-btn="true"]` | 오늘 착용 기록 완료 상태 또는 스튜디오 적용, 캘린더 이동 완료<br/>`[data-morning-look-recorded="true"]` | **E2E**: `morning-look.spec.ts`<br/>API/Unit: `morningLook.test.ts` |

### D. 캘린더 · 여행 패킹 (3/3 E2E)

| UPM-ID | 우선순위 | 여정 | 시작점 (Entry) | 끝점 (Exit) | 임플란트 테스트 |
| :--- | :---: | :--- | :--- | :--- | :--- |
| `UPM-CAL-01` | **P0** | OOTD 일자별 착용 기록 추가 · 원자적 수정 · 삭제 | `/calendar`<br/>캘린더 날짜 셀 선택 후 슬라이드 드로어에서 착용 의류 저장<br/>`[data-calendar-date]` | 캘린더 날짜 셀(.has-entry) 반영, 수정·삭제 및 누적 착용 횟수 정확 동기화<br/>`[data-calendar-date].has-entry` | **E2E**: `user-process-map-journeys.spec.ts`<br/>API/Unit: `wave1RetentionCore.test.ts`, `wave1CoreFixes.test.ts` |
| `UPM-CAL-02` | **P2** | 캘린더 일일 출석 체크(+10 i) 및 .ics 외부 캘린더 내보내기 | `/calendar`<br/>캘린더 상단 출석 체크 카드 버튼 또는 .ics 내보내기 버튼 탭<br/>`[data-calendar-attendance-btn="true"]` | 출석 잔액·연속 일수 UI 갱신 및 서버 권위 거래 원장(version CAS) 동기화 완료<br/>`[data-calendar-attendance-card="true"]` | **E2E**: `mobile-flows.spec.ts`<br/>API/Unit: `wave2GrowthAndSync.test.ts`, `waveCEconomyLedgerAndAttendance.test.ts` |
| `UPM-CAL-03` | **P1** | AI 여행 패킹 리스트 생성 · 체크 · 관리 | `/calendar`<br/>캘린더 상단 [여행 패킹] 버튼 탭<br/>`[data-calendar-packing-btn="true"]` | 생성된 여행 패킹 요약 카드·캡슐 레일·미세탁 교체 및 일자별 체크리스트 영속 저장<br/>`[data-packing-summary="true"]` | **E2E**: `user-process-map-journeys.spec.ts`, `a2ui-wave3-decision-sheets.spec.ts`<br/>API/Unit: `wave2GrowthAndSync.test.ts`, `a2uiWave3DecisionApi.test.ts` |

### E. 리포트 · 리셀 · 제휴 (4/4 E2E)

| UPM-ID | 우선순위 | 여정 | 시작점 (Entry) | 끝점 (Exit) | 임플란트 테스트 |
| :--- | :---: | :--- | :--- | :--- | :--- |
| `UPM-STATS-01` | **P0** | 내 옷장 리포트(중복방지 절약액 · 활용률 · 결품 위시 담기) | `/stats`<br/>하단 [리포트] 탭 진입 후 결품 추천 카드에서 [위시에 후보 담기] 선택<br/>`[data-stats-mindful-bento="true"]` | 절약액·활용률 정상 표시 및 결품 추천 아이템 위시리스트 영속 저장(.is-saved)<br/>`[data-gap-save-btn].is-saved` | **E2E**: `wave-commercial-flows.spec.ts`, `a2ui-wave3-decision-sheets.spec.ts`<br/>API/Unit: `wave1RetentionCore.test.ts`, `wardrobeInsights.test.ts` |
| `UPM-STATS-02` | **P0** | 옷장 빈틈 제휴 탐색 시트 · 위시 저장 후 스튜디오 이동 | `/stats`<br/>결품 추천 카드 [제휴 탐색] 버튼 탭<br/>`[data-gap-open-sheet-btn]` | A2UI 1.0 예산·톤 필터, 4개 HTTPS 제휴 링크 노출 및 위시 저장 후 피팅 스튜디오 전환<br/>`[data-gap-affiliate-sheet="true"]` | **E2E**: `wave-commercial-flows.spec.ts`, `a2ui-wave3-decision-sheets.spec.ts`<br/>API/Unit: `wave6AccountExport.test.ts`, `wave6CareAffiliateAndBackup.test.ts` |
| `UPM-STATS-03` | **P1** | 잠자는 옷 리셀 판매 키트(당근·번개·KREAM) & OOTD 공유 카드 | `/stats`<br/>잠자는 옷 카드에서 [리셀 키트] 버튼 탭<br/>`[data-sleeper-resale-btn]` | 리셀 판매 스펙 카드·플랫폼 문구 및 OOTD 카드 프리뷰 정상 동작<br/>`[data-resale-ootd-modal="true"]` | **E2E**: `user-process-map-journeys.spec.ts`<br/>API/Unit: `wave2GrowthAndSync.test.ts`, `wave2ResaleOotdPacking.test.ts` |
| `UPM-STATS-04` | **P0** | 온디바이스 얼굴 피부톤 분석(0B 업로드) · 체형 프로필 저장 | `/stats`<br/>우측 상단 프로필 버튼 또는 [사진 · 피부톤 / 체형 설정] 탭 | 퍼스널 컬러·체형 스펙 저장 및 아바타·피팅 스튜디오 동기화 | **E2E**: `mobile-flows.spec.ts`, `inclusive-isometric-vton.spec.ts`<br/>API/Unit: `profileHandednessVton.test.ts`, `wave2AuthOAuthAndProfileHardening.test.ts` |

### F. 의류 케어 · 데이터 백업 (2/2 E2E)

| UPM-ID | 우선순위 | 여정 | 시작점 (Entry) | 끝점 (Exit) | 임플란트 테스트 |
| :--- | :---: | :--- | :--- | :--- | :--- |
| `UPM-CARE-01` | **P1** | 스마트 세탁 바구니 코스 분류 · 주변 세탁소 지도 · 소재 가이드 연동 | `/closet`<br/>옷장 상단 세탁 바구니 아이콘 버튼 탭<br/>`[data-laundry-basket-toggle="true"]` | 세탁 바구니 서버 동기화(PUT /api/laundry-basket) 및 케어 가이드 전환<br/>`[data-laundry-open-care-archive="true"]` | **E2E**: `user-process-map-journeys.spec.ts`<br/>API/Unit: `wave2GrowthAndSync.test.ts`, `smartLaundryAndTpoSuite.test.ts` |
| `UPM-CARE-02` | **P0** | 환절기 의류 케어 체크리스트 · 방문수거 · JSON/CSV/룩북 백업 | `/stats`<br/>계정 설정 -> [의류 케어] 또는 [데이터 백업] 탭<br/>`[data-account-care-archive-card="true"]` | 체크리스트 진행률 갱신 및 민감정보 0건 포터블 백업 다운로드 준비 완료<br/>`[data-care-archive-sheet="true"]` | **E2E**: `wave-commercial-flows.spec.ts`<br/>API/Unit: `wave6AccountExport.test.ts`, `wave6CareAffiliateAndBackup.test.ts` |

### G. 구독 · 계정 · 알림 · PIPA 삭제 (12/13 E2E)

| UPM-ID | 우선순위 | 여정 | 시작점 (Entry) | 끝점 (Exit) | 임플란트 테스트 |
| :--- | :---: | :--- | :--- | :--- | :--- |
| `UPM-ACCT-01` | **P0** | iNVTRY Pro 기간 결제/해지 · 자동 갱신 없음 및 환불 안내 · 네이티브 IAP 3.1.1 가드 | `/stats`<br/>계정 설정 -> [멤버십 · AI 사용량 및 Pro 업그레이드] 탭<br/>`[data-account-pro-billing-btn="true"]` | 할당량·단건 결제(자동 갱신 없음) 및 법령 기준 메일 환불 안내 노출, 체크아웃 호출 응답 상태 메시지 표시<br/>`[data-pro-status-message="true"]` | **E2E**: `wave-commercial-flows.spec.ts`<br/>API/Unit: `wave3VtonJobsAndBilling.test.ts`, `wave3AuthBillingErasureHardening.test.ts` |
| `UPM-ACCT-02` | **P1** | 매일 07:30 날씨 코디 웹푸시 알림 설정 (잠자는 옷 주간 알림은 준비 중) | `/stats`<br/>계정 설정 -> [알림 설정] 토글 스위치 탭<br/>`[data-account-notifications-card="true"]` | 알림 토글 상태(aria-checked) 서버 영속 저장(dailyWeatherEnabled) 및 재조회 일치<br/>`[data-notif-toggle="daily_weather"][aria-checked]` | **E2E**: `user-process-map-journeys.spec.ts`<br/>API/Unit: `wave4PushScaleAndAuth.test.ts`, `wave5LiveWiringAndLocks.test.ts` |
| `UPM-ACCT-03` | **P2** | 비밀번호 변경 · Google 계정 연동/해제 · 화면 테마/투명도 조정 | `/stats`<br/>계정 설정에서 테마·투명도 슬라이더 또는 비밀번호/계정 연결 조작 | 테마·투명도 전 화면 동기화 및 보안 설정 안전 업데이트 | **E2E**: `mobile-flows.spec.ts`<br/>API/Unit: `googleAuth.test.ts`, `p0FrontendFixes.test.ts` |
| `UPM-ACCT-04` | **P0** | 계정 및 모든 개인 데이터 즉시 영구 삭제 (PIPA / 스토어 5.1.1) | `/stats`<br/>계정 설정 최하단 [계정 영구 삭제] 2단계 확인 실행 | 계정 영구 삭제 완료 및 로그아웃/초기 화면 전환 | **E2E**: `mobile-flows.spec.ts`, `browser-account-deletion.spec.ts`<br/>API/Unit: `accountErasureStoreGaps.test.ts`, `cbtAuthAndFeedback.test.ts` |
| `UPM-ACCT-05` | **P0** | Google Gemini 전송 1회 동의 · 계정 설정에서 철회 (스토어 5.1.2(i)) | `/onboarding, /outfits`<br/>온보딩 사진 선택 또는 첫 AI 피팅 직전에 동의 화면 표시 (서버 428 AI_CONSENT_REQUIRED 응답 시에도 표시)<br/>`[data-ai-consent-modal="true"]` | users.ai_processing_consent_at 저장/해제, 동의 전에는 서버가 Gemini 호출을 차단<br/>`[data-ai-consent-toggle="true"][aria-checked]` | **E2E**: `user-process-map-journeys.spec.ts`<br/>API/Unit: `aiProcessingConsent.test.ts`, `googleAuth.test.ts` |
| `UPM-ACCT-06` | **P2** | 아이 프로필 관리 (보호자 계정 아래, 로그인 없음 · 기능 플래그) | `/api/child-profiles`<br/>CHILD_PROFILES_ENABLED=1일 때만 열림(기본 꺼짐). 화면은 아직 없음 | 보호자 본인의 아이 프로필만 조회·수정·삭제되고, 아이별 AI 동의 시각이 남음 | **E2E**: _미커버_<br/>API/Unit: `childProfiles.test.ts` |
| `UPM-AI-02` | **P1** | ChatGPT · Claude 원격 MCP 커넥터 (OAuth 2.1 + PKCE S256 + Streamable HTTP) | `/stats, /oauth/authorize`<br/>계정 설정 AI 커넥터 패널의 MCP 카드에서 주소 복사 또는 외부 AI 앱 OAuth 승인 진입<br/>`[data-ai-mcp-card="true"]` | OAuth 2.1 + PKCE S256 승인 모달([data-mcp-oauth-consent="true"])을 통해 외부 AI 앱 연결 완료, A2UI 1.0 리소스·서명 썸네일 병행 응답 및 설정에서 즉시 해제 가능<br/>`[data-mcp-oauth-consent="true"]` | **E2E**: `user-process-map-journeys.spec.ts`<br/>API/Unit: `phase2AlwaysOnAiAndMcp.test.ts`, `a2uiWave4McpA2ui.test.ts` |
| `UPM-HQ-01` | **P1** | Mooncrew 가입·워크스페이스·권한·감사 로그·계정 내보내기/삭제 (/api/hq/v1, HQ_ENABLED 플래그) | `/api/hq/v1/auth/:provider/start`<br/>HQ_ENABLED=1일 때 Google 또는 GitHub로 로그인 (옷장 앱과 별도 계정) | 플래그가 켜진 환경에서 가입·워크스페이스·AI 등록·감사 로그·내보내기·삭제가 테넌트 격리 상태로 동작 (플래그가 꺼지면 모든 경로 404) | **E2E**: `hq-accounts.spec.ts`<br/>API/Unit: `hqAccounts.test.ts`, `hqAbuseRetention.test.ts` |
| `UPM-HQ-02` | **P1** | Mooncrew MCP 연결: AI 외형 자기 선택·사용량 보고·승인 요청/결과·자기 상태 알림, 사용량 API 커넥터 (/api/hq/v1/mcp) | `/api/hq/v1/workspaces/:workspaceId/agents/:agentId/token`<br/>HQ_ENABLED=1 워크스페이스 소유자가 AI별 MCP 토큰을 한 번 발급받아 Claude·Cursor 등에 붙여 넣음 | AI 한 명 = 토큰 하나 = 캐릭터 하나로 연결되고, 외형 제안·사용량·승인이 테넌트 격리 상태로 오감. 외부 워크스페이스는 서버 측 실행 없음 | **E2E**: `hq-connect-quest.spec.ts`<br/>API/Unit: `hqConnect.test.ts`, `hqAgentStatus.test.ts` |
| `UPM-HQ-03` | **P1** | Mooncrew 실시간: 60초 일회용 WebSocket 티켓과 워크스페이스별 Durable Object 방 (배포 전) | `/api/hq/v1/workspaces/:workspaceId/ws-ticket`<br/>HQ_ENABLED=1, HQ_DO_INTERNAL_SIGNING_KEY·HQ_REALTIME_ORIGIN이 설정된 상태에서 HQ 앱이 사무실 화면을 열 때 | 서버 여러 대에서도 같은 워크스페이스 사용자 모두가 같은 이벤트를 받고, URL에 영구 토큰이 실리지 않음. 실시간 장애는 DB 기록에 영향 없음 | **E2E**: `hq-realtime-ticket.spec.ts`<br/>API/Unit: `hqRealtime.test.ts`, `hqRealtimeTicket.test.ts` |
| `UPM-HQ-04` | **P2** | Mooncrew 참 뷰: AI 한 명을 크게 보고 스와이프로 바꾸며 승인·옷 이유·해금·활동 확인 (VITE_HQ_CHARM 플래그, 기본 꺼짐) | `/hq/?view=charm`<br/>VITE_HQ_CHARM=1로 빌드하고 HQ_ENABLED=1인 서버에서 /hq/?view=charm을 열 때. 플래그가 없으면 /connect 화면이 그대로 열림 | AI 상태와 승인을 한 손으로 확인·결정. 플래그가 꺼진 기본 빌드에서는 기존 /connect 동작 그대로 | **E2E**: `hq-charm-flag.spec.ts`<br/>API/Unit: `hqConnect.test.ts`, `hqAccounts.test.ts` |
| `UPM-HQ-05` | **P2** | Mooncrew 개인정보처리방침·이용약관 보기 (결정 D12: 초안 그대로 베타 게시, 한영 전환) | `/hq/?view=privacy`<br/>/hq 연결 화면 아래 개인정보처리방침·이용약관 링크. 플래그 없이 항상 열림 | 로그인 없이 방침과 약관을 읽고 연결 화면으로 돌아감. 서버 호출 없음 | **E2E**: `hq-legal.spec.ts`<br/>API/Unit: `hqLegal.test.ts`, `hqView.test.ts` |
| `UPM-HQ-06` | **P1** | Mooncrew 고객 사무실 — 임원실(/dev-slice)에 내 AI들이 앉아 일하는 모습 보기 | `/dev-slice/?source=mooncrew`<br/>?source=mooncrew로 열 때만 켜짐. 없으면 기존 iNVTRY 임원실 그대로 | 로그인 전이거나 HQ가 꺼져 있으면 빈 Mooncrew 사무실과 안내 문구. iNVTRY 임원·사내 데이터는 보이지 않음 | **E2E**: `hq-mooncrew-office.spec.ts`<br/>API/Unit: `hqAgentCharacter.test.ts`, `mooncrewOfficeBridge.test.ts` |

### H. CBT 피드백 · 관리자 (6/6 E2E)

| UPM-ID | 우선순위 | 여정 | 시작점 (Entry) | 끝점 (Exit) | 임플란트 테스트 |
| :--- | :---: | :--- | :--- | :--- | :--- |
| `UPM-OPS-01` | **P1** | CBT 플로팅 구름 위젯 스크린샷 · 다중 이미지 버그/의견 제보 | `/stats`<br/>화면 우측 하단 플로팅 구름 버튼 탭<br/>`[data-testid="cbt-cloud-fab"]` | POST /api/cbt/feedback 2xx 접수 완료 및 전송 확인 화면 표시<br/>`[data-testid="cbt-feedback-sheet"]` | **E2E**: `user-process-map-journeys.spec.ts`<br/>API/Unit: `cbtAuthAndFeedback.test.ts`, `cbtFloatingCloudWidget.test.ts` |
| `UPM-OPS-02` | **P1** | 관리자 RBAC 권한 · CBT 초대코드 · 주간 가입자 재방문율 분석 (/admin) | `/admin`<br/>관리자 계정으로 하단 [Admin] 탭 진입<br/>`[data-admin-management-page="true"]` | 관리자 서브탭 전환 및 권한·CBT 정책 실시간 반영<br/>`[data-admin-subtab="analytics"]` | **E2E**: `user-process-map-journeys.spec.ts`<br/>API/Unit: `wave2GrowthAndSync.test.ts`, `rbacSiteDemo.test.ts` |
| `UPM-OPS-03` | **P1** | 대표 정시 운영 브리핑(08:00·18:00 KST) 및 15분 장애 감시 알림 | `/api/ops/founder-briefing`<br/>GCP Cloud Scheduler(OIDC) 또는 운영 토큰으로 정시 브리핑·15분 장애 감시 호출 | 브리핑 슬롯별 1회 발송(ops_briefing_dispatches) 및 장애·복구 상태 기록(ops_watchdog_state) | **E2E**: `user-process-map-journeys.spec.ts`<br/>API/Unit: `opsBriefingRouter.test.ts`, `founderBriefingAndAlerts.test.ts` |
| `UPM-OPS-04` | **P1** | CBT A2UI 개선 방안 · 대표 1클릭 승인 · 자동 개발/배포 및 지표 진단 | `/admin, /api/admin/cbt-feedback/:id/approve`<br/>브리핑 이메일 7일 서명 승인 링크 열람 또는 관리자 CBT 피드백함 승인 버튼 클릭<br/>`[data-cbt-approve-deploy-btn]` | A2UI 승인 카드·지표 진단 브리프가 표시되고, 승인·보류 상태 영속 저장 및 GitHub Actions 개발·배포 워크플로우 실행이 완료됨<br/>`[data-cbt-approval-block]` | **E2E**: `user-process-map-journeys.spec.ts`<br/>API/Unit: `cbtAuthAndFeedback.test.ts`, `a2uiWave2OpsApi.test.ts` |
| `UPM-OPS-05` | **P1** | 자율 AI 가상 사옥 · CISA 2계층 의장 관제 · AIN Talk A2UI (/dev-office, 구 /dev) | `/dev-office`<br/>/dev-office 경로 진입 (/dev는 임원실로 바뀜. 공개 투자자 쇼케이스 시뮬레이션 가동 및 상단 의장 관제 버튼 선택)<br/>`[data-devhq-root="ready"]` | 2종 스킨 전환, 16인 리더 인스펙터, 18.0x 이사회 표결, CISA 2계층 의장 인증 게이트([data-devhq-modal="chairman"])와 AIN Talk SSE 스트리밍·A2UI 1.0 카드(Tier-1 E2E 마스킹·Tier-2 API 인라인 승인)가 정상 작동함<br/>`[data-devhq-modal="chairman"]` | **E2E**: `dev-hq-showcase.spec.ts`<br/>API/Unit: `devHqRouter.test.ts`, `a2uiWave2OpsApi.test.ts` |
| `UPM-OPS-06` | **P1** | 화이트라벨 AI 사옥 플랫폼 OS · 구독 OAuth 워커 브리지 · 2단계 실전 실행 · 통합 인박스 · 1클릭 DB 발행 (/office-studio, /dev 임원실 = /dev-slice) | `/office-studio, /dev, /dev-slice`<br/>/office-studio에서 1~6인 동적 AI 사원·화이트라벨 팩을 1클릭 DB 발행하거나 /dev-slice 통합 인박스·직접 지시·구독 OAuth 워커 브리지로 6/6 인프라·실전 결재 집행<br/>`[data-testid="studio-publish-live-btn"]` | 1클릭 DB 발행·1~6인 동적 사원 배치·6/6 실측 커넥터·구독 OAuth AI 워커 작업 수령/진행/완료 보고·통합 인박스 2단계 확인 모달([data-testid="inbox-confirm-modal"]) 기반 실전 결재 집행 완료<br/>`[data-testid="slice-approval-card"]` | **E2E**: `officePlatform.spec.ts`, `dev-exec-suite.spec.ts`, `dev-live-board.spec.ts`<br/>API/Unit: `officePlatformBridge.test.ts`, `officeWorkerBridge.test.ts` |

## 4. 자동 유지보수 · QC 거버넌스

- **0.2초 사전 감지기**: `scripts/detect-process-map-drift.mjs`가 신규 화면·라우트·API·권한·이벤트 변경 시에만 업데이트 필요 경고를 발생시킵니다.
- **전담 큐레이터 (Maker)**: `.agent/agents/process-map-curator.md`가 `git diff` 기반으로 `src/contracts/userProcessMap.ts` 갱신 및 `UPM-ID` 임플란트를 수행합니다.
- **기존 QC 감사 (Checker)**: `.agent/agents/pr-test-analyzer.md` (Section 5: UPM QC Audit) 및 `.agent/agents/agent-evaluator.md`가 시작·끝점 실존성과 테스트 행동 검증 품질을 교차 검사합니다.


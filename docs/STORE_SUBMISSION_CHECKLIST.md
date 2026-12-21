# iNVTRY 첫 스토어 제출 체크리스트 (App Store · Google Play)

- 대상 앱: **iNVTRY** (`com.ainventory.app`) — `https://ainvtry.com/app`의 Capacitor 네이티브 래퍼
- 대상 스토어: Apple App Store / Google Play
- 영문 심사자 가이드: [STORE_REVIEW_GUIDE.md](./STORE_REVIEW_GUIDE.md)
- 작성 원칙: 코드에서 확인된 사실만 반영했습니다. 확인되지 않은 값은 `확인 필요`로 표기했습니다.

---

## 1. 이번 브랜치에서 바뀐 것

- **Android 불필요 권한 제거**: 미사용 `@capacitor/local-notifications`에서 병합되던 `SCHEDULE_EXACT_ALARM`, `RECEIVE_BOOT_COMPLETED`를 `tools:node="remove"`로 제거했습니다.
- **iOS `Info.plist` 권한 문구 보완**:
  - `NSPhotoLibraryAddUsageDescription` 추가 (OOTD 공유 카드·피팅 이미지 "Save Image" 크래시 방지).
  - `NSLocationWhenInUseUsageDescription`을 날씨가 아닌 주변 세탁소·수선소 검색 용도로 수정했습니다.
- **iOS `PrivacyInfo.xcprivacy` 보강**: `NSPrivacyTracking: false` 유지, 수집 항목 9종 반영(`Email`, `UserID`, `PhotosorVideos`, `CoarseLocation` 비연결, `PurchaseHistory`, `ProductInteraction`, `Name`, `OtherUserContent`, `CustomerSupport`).
- **웹 계정 삭제 경로 신설**: 안내 페이지(`https://ainvtry.com/account-deletion/`)와 로그인 후 삭제 카드 진입 경로(`https://ainvtry.com/app/account/delete`)를 추가했습니다.
- **계정 삭제 누락 보완**: 삭제된 옷장의 일일 코디 디렉터 캐시, 수신 대기·수락된 공유 초대 정보, 탈퇴자 피팅 작업이 만든 VTON 렌더 캐시(콘텐츠 해시), 인메모리 VTON 텔레메트리 삭제를 추가했습니다.

---

## 2. 공통 준비물

| 항목 | 현재 상태 / 입력값 | 비고 |
| --- | --- | --- |
| Privacy Policy URL | `확인 필요` | 현재 앱 내 모달(`LegalDisclosureModal`)만 존재. 공개 웹 페이지 개설 필수 |
| Support URL | `확인 필요` | 앱 지원 페이지 URL 필요 |
| Account Deletion URL | `https://ainvtry.com/account-deletion/` (안내)<br>`https://ainvtry.com/app/account/delete` (실행) | 웹 삭제 페이지에 로그인 불가 사용자용 지원 연락처 추가 필요 |
| 심사 연락처 (이메일·전화) | `확인 필요` | 개인 이메일 대신 공용 지원 연락처 사용 권장 |
| Demo Access | 로그인 화면 `샘플 옷장으로 체험하기`/`사이트 데모 체험하기`(샘플·사이트 데모, 계정 삭제 불가), `온보딩 처음부터 체험하기`(공용 `onboarding_demo` 계정, 매 로그인 초기화·삭제 시 다음 로그인에 재생성), 전용 심사 계정(`확인 필요`) | `site_demo` 역할은 삭제 불가. `CBT_INVITE_GATE_ENABLED` 사용 시 신규 가입 차단 가능 → 심사자 가입/삭제 테스트 경로 필수 |
| 영문 심사 가이드 | [STORE_REVIEW_GUIDE.md](./STORE_REVIEW_GUIDE.md) | 심사 제출 전 최신 계정 정보·정책 문구 동기화 필요 |

- [ ] 공개 Privacy Policy URL 개설 및 양 스토어·앱 내 링크 일치 확인
- [ ] Support URL 및 공용 지원 연락처 확정 (웹 삭제 페이지에도 반영)
- [ ] 심사자용 로그인·회원가입·계정 삭제 테스트 경로 확보 (`CBT_INVITE_GATE_ENABLED` 점검)

---

## 3. App Store Connect 체크리스트

### 3-1. App Information & 기본 설정
- [ ] Bundle ID `com.ainventory.app`, 앱 이름 `iNVTRY` 확인 (부제·카테고리·마케팅 URL: `확인 필요`)
- [ ] Privacy Policy URL / Support URL 입력 (`확인 필요`)
- [ ] 지원 기기 확인: `TARGETED_DEVICE_FAMILY "1,2"` (iPhone + iPad, iOS 15+)
- [ ] Associated Domains 확인: `applinks:ainvtry.com`
- [ ] Push entitlement 확인: `App.entitlements`의 `aps-environment=development` (App Store export 시 Xcode가 `production`으로 전환)
- [ ] 언어 설정 점검: `CFBundleDevelopmentRegion=en`이나 `Info.plist` 문구는 한국어이며 `InfoPlist.strings` 현지화 없음 (§8 결정)

### 3-2. Age Rating 입력값
- [ ] 랜덤 배경 뽑기(가챠): 무료·출석 `"i coins"`로만 이용(현금 결제 없음, 모달에 확률 표시) — 콘솔 관련 문항 기준 검토 (`확인 필요`)
- [ ] `Closet AI`: AI 생성 채팅 기능 포함 — 생성형 콘텐츠 관련 문항 확인 (`확인 필요`)
- [ ] 공유 옷장: 초대 멤버 간 비공개 공유만 존재, 공개 UGC 피드 없음
- [ ] 최종 Age Rating 등급 산출 및 확정 (`확인 필요`)

### 3-3. App Privacy (Nutrition Label)
`NSPrivacyTracking: false`. 제3자 분석·광고 SDK, Firebase, ATT(`NSUserTrackingUsageDescription`) 없음.

| Data Type | Collected? | Linked to User? | Tracking? | Purposes | 코드 근거 / 비고 |
| --- | --- | --- | --- | --- | --- |
| Email Address | Yes | Yes | No | App Functionality | 로그인·OTP·초대·뉴스레터(Resend 발송) |
| Name | Yes | Yes | No | App Functionality | 이름·사용자명 |
| User ID | Yes | Yes | No | App Functionality, Analytics | 내부 ID, Google/Apple OAuth ID |
| Photos or Videos | Yes | Yes | No | App Functionality | 의류/영수증(GCS·Gemini), 온보딩 체형추정 사진(미저장·Gemini), 온디바이스 MediaPipe 피부톤 분석 후 기기 저장 얼굴 사진(서버·Gemini/Vertex 피팅 전송), 피팅 결과(GCS 24h), 소유 증빙(해시·라이브니스 점수·선택적 Gemini 위변조 검사), 피드백 스크린샷 |
| Coarse Location | Yes | No | No | App Functionality | 주변 세탁소·수선소 검색 시 서버 경유 Google Maps Places 전송(미저장). 날씨는 사용자 선택 도시 좌표로 Open-Meteo 직접 호출 |
| Purchase History | Yes | Yes | No | App Functionality | 웹 Toss/PortOne 구독·결제 이력, AI 크레딧 원장, 진품감정 결제 주문(카드 정보 서버 미접촉) |
| Product Interaction | Yes | Yes (로그인 시 `user_id` 저장) | No | Analytics | 자체 `product_events` 23종(PII 키 제거, 계정 삭제 시 삭제됨) |
| Other User Content | Yes | Yes | No | App Functionality | 옷장·코디·기록, Closet AI 채팅(Gemini 또는 사용자 OpenRouter), 암호화된 사용자 OpenRouter 키, MCP OAuth 토큰 |
| Customer Support | Yes | Yes | No | App Functionality | CBT 피드백(메시지·스크린샷·기기/진단 정보, Resend 알림) |
| 신체 치수·체지방률 등 | **결정 필요** | Yes | No | App Functionality | `users` 저장 및 Gemini/Vertex 피팅 프롬프트 전송. 현재 `PrivacyInfo.xcprivacy` 미선언 (§8 결정) |

- [ ] **Guideline 5.1.2(i) 확인**: 얼굴/전신 사진과 프로필 데이터를 Google Gemini(제3자 AI)로 전송하기 전 전용 앱 내 동의 단계가 현재 없음 (§8 결정)

### 3-4. Export Compliance · Sign in with Apple · IAP (3.1.1)
- [ ] **Export Compliance**: `Info.plist`에 `ITSAppUsesNonExemptEncryption` 키 없음 — 표준 암호화 면제 여부 확인 후 키 추가 또는 제출 시 응답 (`확인 필요`)
- [ ] **Sign in with Apple**: 이메일·Google·Apple 로그인 제공. 현재 Apple ID 토큰만 사용하여 refresh token 미저장 → **계정 삭제 시 Apple 토큰 철회(Revocation) 미구현** (`APPLE_TEAM_ID`/`KEY_ID`/개인키 및 code 교환 필요, §8 결정)
- [ ] **IAP (Guideline 3.1.1)**: 유료 결제는 웹(Toss Payments/PortOne) 전용. 네이티브 앱에서는 웹 결제를 숨기고 무료 CBT Pro 잠금 해제만 노출. 네이티브 내 외부 결제 유도 문구·링크 부재 재확인

### 3-5. App Review Notes 영문 초안 (복사해 사용)
```text
App Overview:
iNVTRY (com.ainventory.app) is a Capacitor wrapper of our web app (https://ainvtry.com/app) for 3D wardrobe management and AI styling. See docs/STORE_REVIEW_GUIDE.md for a full walkthrough.

Demo & Account Access:
- On the sign-in screen, "Explore with Sample Closet" / "Try Site Demo Account" opens a demo closet (account deletion is disabled there).
- "Try onboarding from the start" signs in to a shared demo member account that resets on every demo login.
- For full signup and account deletion testing (CBT invite gate may be enabled): [Dedicated reviewer account / invite code: 확인 필요].

Subscriptions & In-App Purchases (Guideline 3.1.1):
Paid web checkout (Toss Payments / PortOne) is hidden inside the native app shell. Reviewers can unlock Pro features for free via the CBT Pro option without entering payment details.

Permissions & Privacy:
- Camera & Photo Library: Used to capture/select garment, receipt, and care-label photos, run live possession-proof capture (video only, audio:false), and save OOTD/try-on images.
- Location (When In Use): Used only to find nearby laundry and tailor shops; coordinates are not stored. Weather uses the user-selected city, not device location.
- Gacha: Random backdrop draws use only free/attendance "i coins" (no real-money purchase); drop rates are shown in the store modal.
- Account Deletion: Tap the top "계정 설정" (person-gear) icon -> Account Settings sheet -> "계정 및 개인 데이터 영구 삭제" -> confirm. On the web: https://ainvtry.com/account-deletion/ (steps) and https://ainvtry.com/app/account/delete (sign in, then the deletion card opens).
```

### 3-6. Screenshots
- [ ] `TARGETED_DEVICE_FAMILY "1,2"` 기준으로 iPhone + iPad 스크린샷 준비 (또는 §8-6 결정). 상세 규격은 §7.

---

## 4. Google Play Console 체크리스트

### 4-1. App content — Privacy policy
- [ ] 공개 Privacy Policy URL 등록 (`확인 필요` — 현재 앱 내 모달만 존재)

### 4-2. Data safety 입력표
> Google Play 콘솔에서는 제3자 전송이 서비스 제공자(Service provider) 예외에 해당하는지 여부에 따라 `Shared` 체크가 달라집니다. 아래 표의 제3자 전송 대상을 기준으로 콘솔 문항을 최종 확인하세요.
>
> **권장 답변**: Google Cloud(Gemini/Vertex 포함)·Resend·Cloudflare·Render·Google Maps는 우리 대신 처리하는 서비스 제공자이고, OpenRouter는 사용자가 자기 키를 직접 연결한 경우라 Play 정의상 "Shared"가 아닌 것으로 답하는 안을 권장합니다. 진품감정 실모드(LegitGrails·국내 감정소)를 켜면 다시 검토합니다. **법률 검토 때 확인 필요.**
> 신체 치수·체지방률은 Play의 `Health and fitness → Health info`로 분류할지 `Other personal info`로 둘지 §8-4와 함께 결정합니다.

| Data Type | Collected | Shared (제3자 전송 대상) | Ephemeral | Required / Optional | Purposes | 비고 |
| --- | --- | --- | --- | --- | --- | --- |
| Name | Yes | No | No | `확인 필요` | App functionality | 이름·사용자명 |
| Email address | Yes | Yes (Resend 이메일 발송 — 예외 확인) | No | Required (이메일 로그인/초대 시) | App functionality, Account management | OTP·비밀번호 재설정·초대·뉴스레터 |
| User IDs | Yes | No | No | Required | App functionality, Account management, Analytics | 내부 ID, Google/Apple OAuth |
| Other personal info (신체·연령·성별·피부톤) | Yes | Yes (Google Gemini/Vertex AI — 예외 확인) | No | Optional | App functionality | `users` 저장, 피팅 프롬프트 전송 |
| Photos and videos | Yes | Yes (Gemini/Vertex AI; 진품감정 실모드 시 LegitGrails 또는 국내 제휴 감정소) | 온보딩 추정 사진: Yes<br>의류·영수증: No<br>피팅 결과: 24h 임시 | Optional | App functionality | GCS 비공개/임시 버킷, 기기 저장 얼굴 사진(MediaPipe 피부톤 분석 후 피팅 전송), 소유 증빙(해시·라이브니스 점수·선택적 Gemini 검사) |
| Approximate location | Yes | Yes (서버 경유 Google Maps Places — 예외 확인) | Yes (미저장) | Optional | App functionality | 주변 세탁소·수선소 검색 전용. 날씨는 선택 도시 좌표로 Open-Meteo 호출 |
| Purchase history | Yes | No (웹 Toss/PortOne 결제, 카드 미수집) | No | Optional | App functionality, Account management | 구독·결제 이력, AI 크레딧 원장 |
| Other user-generated content | Yes | Yes (Closet AI 채팅 → Gemini 또는 사용자 OpenRouter) | No | Optional | App functionality | 옷장·코디·채팅 내역, 암호화 OpenRouter 키, MCP OAuth 토큰 |
| App interactions | Yes | No (제3자 분석/광고 SDK 없음) | No | Required | Analytics | 자체 `product_events` 23종 (PII 키 제거) |
| Diagnostics / Device info | Yes | Yes (CBT 피드백 Resend 알림 — 예외 확인) | No (IP는 레이트 리밋 일시 사용) | Optional | App functionality | CBT 피드백 제보 시 수집 |

- [ ] 전송 중 암호화(HTTPS) 및 제3자 광고·트래킹 SDK 없음 확인
- [ ] 호스팅 인프라(Cloudflare Workers, GCP Cloud Run/Cloud SQL/GCS 서울, Render) 고지 내용과 개인정보처리방침 일치 확인

### 4-3. Data deletion 답변 및 URL
- [ ] Delete account URL 입력: `https://ainvtry.com/account-deletion/` (안내) / `https://ainvtry.com/app/account/delete` (실행)
- [ ] 웹에서 계정 삭제 가능 여부: `Yes` (단, 로그인 불가 사용자용 지원 연락처 보완 필요)
- [ ] 계정 삭제 없이 일부 데이터만 삭제 요청 가능 여부: `확인 필요`

### 4-4. Content rating (IARC) · Target audience · Permissions · Graphics
- [ ] **Content rating (IARC)**: 무료 코인(`i coins`) 가챠(현금 결제 없음·확률 표시), AI 채팅(`Closet AI`), 비공개 공유 옷장(공개 UGC 피드 없음), 네이티브 결제 없음 기준으로 설문 작성 → 등급 발급 (`확인 필요`)
- [ ] **Target audience**: 대상 연령대 및 아동 미대상 여부 확정 (`확인 필요`, §8 결정)
- [ ] **Permissions declarations**:
  - `CAMERA` (의류·영수증·케어라벨 촬영, 소유 증빙 `audio:false`), `ACCESS_COARSE_LOCATION` (주변 매장 검색, 백그라운드 없음) 용도 확인
  - `READ_MEDIA_IMAGES`/`READ_EXTERNAL_STORAGE` 미선언(시스템 포토 피커 사용), 마이크 미선언
  - `POST_NOTIFICATIONS`는 네이티브 푸시 미연동 상태 → 유지/제거 결정 필요 (§8-5)
- [ ] **Screenshots & graphics**: 휴대폰 스크린샷, 앱 아이콘, Feature graphic 등 §7

---

## 5. 권한 감사표

| 권한 | 플랫폼 | 사용 기능 | 현재 상태 |
| --- | --- | --- | --- |
| `INTERNET` | Android | 웹앱(`ainvtry.com/app`) 및 API 통신 | 정상 (필수) |
| `VIBRATE` | Android | 햅틱 피드백 | 정상 |
| `CAMERA` | Android | 의류·영수증·케어라벨 촬영(`file input capture`), 소유 증빙(`getUserMedia`, `audio:false`) | 정상 |
| `ACCESS_COARSE_LOCATION` | Android | 주변 세탁소·수선소 지도 검색 전용 (`FINE` 의도적 미선언 → Android 11 이하는 기본 지역 폴백) | 정상 |
| `POST_NOTIFICATIONS` | Android | 선택형 리마인더 용도로 선언 | **주의 (미연동)**: 현재 Web Push 전용, WebView에서 토글 미동작 (§8 결정) |
| `SCHEDULE_EXACT_ALARM` | Android | 미사용 `@capacitor/local-notifications` 병합분 | **제거 완료** (`tools:node="remove"`) |
| `RECEIVE_BOOT_COMPLETED` | Android | 미사용 `@capacitor/local-notifications` 병합분 | **제거 완료** (`tools:node="remove"`) |
| `WAKE_LOCK` | Android | 플러그인 자동 병합 | 잔존 (`확인 필요`) |
| `ACCESS_NETWORK_STATE` | Android | 미사용 `@capacitor/network` 플러그인 병합 | 잔존 (플러그인 정리 검토) |
| `READ_MEDIA_IMAGES` / `READ_EXTERNAL_STORAGE` / 마이크 | Android | 미사용 (시스템 포토 피커 사용) | 미선언 (양호) |
| `NSCameraUsageDescription` | iOS | 의류·영수증·케어라벨 촬영 및 소유 증빙 | 선언됨 (한국어 문구) |
| `NSPhotoLibraryUsageDescription` | iOS | 사진 선택 | 선언됨 (한국어 문구) |
| `NSPhotoLibraryAddUsageDescription` | iOS | 공유 시트 "Save Image" (OOTD 공유 카드·피팅 이미지 저장) | **이번 브랜치 신규 추가** |
| `NSLocationWhenInUseUsageDescription` | iOS | 주변 세탁소·수선소 검색 전용 (날씨 미사용) | **이번 브랜치 문구 수정** |
| `NSUserTrackingUsageDescription` / 마이크 / 연락처 | iOS | 미사용 | 미선언 (양호) |
| `aps-environment` (`App.entitlements`) | iOS | `development` (App Store export 시 `production`) | 설정됨 (네이티브 푸시 자체는 미연동) |

---

## 6. 계정 삭제 점검 결과

### 6-1. 삭제 경로
- **앱 내**: 상단 `계정 설정`(사람+톱니 아이콘) → Account Settings 시트 → 하단 `계정 및 개인 데이터 영구 삭제` → `회원 탈퇴 및 모든 개인 데이터 즉시 영구 삭제` → `영구 삭제 최종 확인` (`DELETE /api/auth/account`)
- **웹**: `https://ainvtry.com/account-deletion/` (안내), `https://ainvtry.com/app/account/delete` (로그인 후 삭제 카드)

### 6-2. 즉시 삭제되는 항목
- **계정·인증**: `users`, `identities`, `roles`, `sessions`, `profile configs`, `progression`, OTP 코드, 비밀번호 재설정 토큰
- **옷장·활동**: 단독 소유 옷장 및 의류·코디·착용 로그·쇼핑 체크·패킹 리스트·세탁, 위시리스트 옷장, 업로드 이미지, 소유 증빙(`capture proofs`), 공유 옷장 멤버십, 본인이 보낸 초대
- **AI·연동**: AI 자격 증명, OpenRouter PKCE 상태, AI 크레딧 원장, Closet AI 세션·메시지, MCP 코드·토큰, `vton_jobs`, AI 사용 로그·쿼터 예약
- **결제·알림·분석·로컬**: 진품감정 원장·신청·결제 주문(`authenticity_payment_orders`), 이코노미 상태·거래, idempotency 키, 푸시 구독, 알림 설정, `product_events`, 로컬 IndexedDB(앱 내 삭제 시)

### 6-3. 보관·익명화되는 항목과 사유
- **유료 구독**: 결제사 고객 ID 제거 후 `canceled` 상태로 보관
- **결제 이벤트(`payment_events`)**: 기록된 payload 제거 후 보관
- **CBT 피드백**: 본문 대체 및 첨부파일 삭제 후 익명화 보관
- **공유 옷장 내 의류**: 타인과 공유 중인 옷장 유지를 위해 잔존
- **뉴스레터 구독**: 별도 동의 항목으로 유지 (이메일 수신거부 링크로 해지)
- **미니게임 리더보드 이름**: 계정과 비연결
- **호스팅 서버 요청 로그**: Cloudflare Workers, GCP, Render 측 인프라 로그

### 6-4. 이번 브랜치에서 수정된 누락 항목
- [x] 삭제된 옷장의 일일 코디 디렉터 캐시 삭제
- [x] 탈퇴자 이메일 수신 대기 초대 삭제 및 수락된 초대의 사용자 ID·이메일 제거
- [x] 탈퇴자 `vton_jobs` 결과에 적힌 콘텐츠 해시 VTON 렌더 캐시(코디 결과 + 기본 모델) 삭제
- [x] 인메모리 VTON 텔레메트리에서 해당 사용자 정보 제거

### 6-5. 아직 남아 있는 미해결 항목 (Open Gaps)
- [ ] **Sign in with Apple 토큰 철회 미구현** (Apple 심사 필수 요건)
- [ ] **`authenticity_payment_orders` 삭제 적정성**: 결제 기록의 법적 보관 의무 확인 필요
- [ ] **동기식(비-job) VTON 렌더 캐시**: 사용자 ID와 미연결, GCS 24시간 수명주기에 의존
- [ ] **삭제 순간 진행 중인 피팅 작업**: 삭제 직후 작업이 끝나면 렌더 캐시가 다시 쓰일 수 있음 (24시간 수명주기로 정리됨, 필요하면 삭제 전 작업 취소 로직 추가)
- [ ] **공개 Privacy Policy URL 부재**: 현재 앱 내 모달(`LegalDisclosureModal`)만 존재
- [ ] **웹 삭제 페이지의 비로그인 지원 연락처 부재**
- [ ] **Apple Guideline 5.1.2(i) 미대응**: 얼굴/전신 사진·프로필의 Google Gemini 전송 전 전용 앱 내 동의 단계 없음

---

## 7. 스크린샷·그래픽 규격

> 아래는 2026년 12월 기준으로 알려진 규격입니다. 제출 직전에 각 콘솔 안내로 한 번 더 확인하세요.

| 플랫폼 | 에셋 | 필수 여부 | 규격 |
| --- | --- | --- | --- |
| App Store | iPhone 6.9" 스크린샷 | 필수 | 1320×2868 또는 1290×2796 (세로), 언어별 1–10장 |
| App Store | iPad 13" 스크린샷 | `TARGETED_DEVICE_FAMILY "1,2"`이면 필수 | 2064×2752 또는 2048×2732 (세로), 1–10장 |
| App Store | 앱 아이콘 | 필수 | 1024×1024 PNG, 투명 배경·둥근 모서리 없음 |
| App Store | App Preview 영상 | 선택 | 기기별 해상도, 15–30초 |
| Google Play | 휴대폰 스크린샷 | 필수 2–8장 | PNG/JPEG, 한 변 320–3840px, 긴 변이 짧은 변의 2배 이하 |
| Google Play | 7"·10" 태블릿 스크린샷 | 태블릿 대응을 홍보할 때 | 휴대폰과 같은 형식 |
| Google Play | 앱 아이콘 | 필수 | 512×512 32-bit PNG, 1MB 이하 |
| Google Play | Feature graphic | 필수 | 1024×500 PNG/JPEG |

- [ ] 네이티브 앱 화면으로 캡처 (웹 결제 버튼이 숨겨진 상태)
- [ ] 테스트 계정의 이름·이메일 등 개인정보가 보이지 않게 캡처
- [ ] 촬영 추천 화면: 코디 스튜디오(AI 피팅), 내 옷장, 캘린더 착용 기록, 옷장 리포트, 계정 설정(삭제 카드 포함 여부는 선택)

---

## 8. 대표님 결정 필요

1. **공개 개인정보처리방침 URL · 지원 URL · 공용 연락처 개설** *(제출 차단 요소)*
   - **권장안**: 개인정보처리방침과 지원 웹 페이지를 공개 개설하고, 개인 이메일이 아닌 공용 지원 연락처를 스토어와 웹 삭제 페이지에 함께 표기합니다.
2. **Sign in with Apple 토큰 철회(Revocation) 구현** *(App Store 리젝 고위험)*
   - **권장안**: `APPLE_TEAM_ID`, `KEY_ID`, 개인키를 준비하고 authorization code 교환 및 계정 삭제 시 Apple 토큰 철회를 제출 전 구현합니다.
3. **제3자 AI(Google Gemini/Vertex AI) 데이터 전송 동의 화면 추가 (Apple 5.1.2(i))**
   - **권장안**: 얼굴/전신 사진과 프로필이 Google Gemini/Vertex AI로 전송되기 전 1회성 앱 내 동의 모달을 추가합니다.
4. **신체 치수·체지방률 등의 `PrivacyInfo.xcprivacy` / App Privacy 선언**
   - **권장안**: `users`에 저장되고 피팅 프롬프트로 전송되므로 App Privacy와 `PrivacyInfo.xcprivacy`에 명시 선언합니다.
5. **미연동 알림 권한(`POST_NOTIFICATIONS`) 및 네이티브 알림 토글 처리**
   - **권장안**: 첫 제출에서는 네이티브 앱의 알림 토글을 숨기거나 "웹에서만 동작" 안내를 붙입니다(심사 2.1 미완성 기능 지적 예방). 네이티브 푸시(FCM/APNs)를 붙일 때 다시 엽니다. `POST_NOTIFICATIONS`는 local-notifications 플러그인이 어차피 병합하므로, 빼려면 `tools:node="remove"`가 필요하고 미사용 플러그인(`local-notifications`, `network`, `push-notifications`)을 package.json에서 정리하는 방법도 있습니다(의존성 변경이라 이번 브랜치에서는 하지 않음).
6. **iOS 지원 기기 범위 (`TARGETED_DEVICE_FAMILY "1,2"` vs `"1"`)**
   - **권장안**: iPad UI 검수·스크린샷이 준비되지 않았다면 첫 제출은 iPhone 전용(`"1"`)으로 출시합니다.
7. **iOS `Info.plist` 언어 설정 (`CFBundleDevelopmentRegion=en` vs 한국어 문구)**
   - **권장안**: `InfoPlist.strings`로 한국어(`ko`)·영문(`en`) 권한 문구를 모두 제공해 영문 심사자와 국내 사용자 모두에게 일관되게 표시합니다.
8. **iOS `ITSAppUsesNonExemptEncryption` 키 추가**
   - **권장안**: 표준 암호화 외 비면제 암호화를 쓰지 않는다면 `Info.plist`에 `false`로 명시해 매 빌드 수동 응답을 줄입니다.
9. **심사자 테스트 계정 및 `CBT_INVITE_GATE_ENABLED` 운영 방식**
   - **권장안**: 심사 기간에 회원가입·계정 삭제까지 바로 검증할 수 있는 전용 심사자 계정(또는 초대 코드)을 발급해 심사 메모에 기입합니다.
10. **진품감정 결제 주문(`authenticity_payment_orders`) 삭제 vs 법적 보관**
    - **권장안**: 결제 기록의 법적 보관 의무 대상인지 확인 후, 보관이 필요하면 `payment_events`처럼 민감 payload·식별자만 제거하고 보관합니다.
11. **Google Play 대상 연령대(Target audience) 및 진품감정 실모드 전환 시점**
    - **권장안**: 첫 제출은 아동 미대상(일반/성인)으로 설정하고, 진품감정은 기본 sandbox 모드를 유지하며 실모드(LegitGrails / 국내 제휴 감정소) 전환 시 제3자 제공 고지를 함께 갱신합니다.
12. **공용 `onboarding_demo` 계정 삭제 허용 여부**
    - 지금은 데모 버튼으로 들어온 누구나 이 공용 계정을 삭제할 수 있고, 다음 데모 로그인 때 다시 만들어집니다. 심사자가 삭제를 시험하는 데는 편하지만, 다른 방문자가 쓰는 중에 세션이 끊길 수 있습니다.
    - **권장안**: 공용 데모는 삭제를 막고, 삭제 시험은 §8-9의 전용 심사자 계정으로 하게 합니다.
13. **Android 11 이하 위치 정밀도**
    - `ACCESS_FINE_LOCATION`을 선언하지 않아 Android 7–11 기기에서는 주변 매장 지도가 현재 위치 대신 기본 지역으로 검색합니다.
    - **권장안**: 지금처럼 대략 위치만 유지(Data safety에 정밀 위치를 신고하지 않아도 됨). 구형 기기 지원이 중요하면 `maxSdkVersion="30"`으로 FINE을 추가하고 정밀 위치를 신고합니다.
